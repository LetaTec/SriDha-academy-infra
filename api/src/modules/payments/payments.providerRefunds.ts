import { createHash } from 'node:crypto';

import type { AppContext } from '../../app/context.js';
import { transaction } from '../../db/client.js';
import { logger } from '../../logging/logger.js';
import {
  PAYMENT_PROVIDER,
  type PaymentGateway,
  type ProviderRefund,
} from './gateway.js';
import {
  applyPaymentEvent,
  EVENT_OUTCOME,
  EVENT_SOURCE,
  flagRefundAfterConfirmedSeat,
} from './payments.lifecycle.js';
import { AUDIT_ACTION, recordAudit } from '../finance/audit.service.js';
import {
  clearReconciliationFailures,
  listQuarantinedRefundSyncsForRetry,
  findPaymentEventOutcome,
  getFinanceJobCursor,
  listFullyRefundedConfirmedSeats,
  listOlderConfirmedPaymentsForRefundCheck,
  listPaymentsAwaitingProviderRefunds,
  listPartiallyRefundedConfirmedSeats,
  listRecentPaidPaymentsForRefundCheck,
  quarantineReconciliation,
  RECONCILIATION_TASK,
  recordReconciliationFailure,
  upsertFinanceJobCursor,
  upsertPaymentRefundSync,
} from './payments.repository.js';

// Refunds made at Razorpay that this system did not hear about (a missed
// webhook, or one that arrived before the payment was known by its
// Razorpay id). They are read from Razorpay and recorded through the same
// validated path as a refund webhook, so a refund already on record is
// matched (by its Razorpay id), never recorded twice.

const REFUND_EVENT_FOR_STATUS: Record<string, string> = {
  pending: 'refund.created',
  processed: 'refund.processed',
  failed: 'refund.failed',
};

const RECENT_WINDOW_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_CURSOR_JOB = 'refund_discovery_daily_90d';
const HISTORICAL_CURSOR_JOB = 'refund_discovery_historical';
const DEFAULT_DAILY_BATCH_SIZE = 50;
const DEFAULT_HISTORICAL_BATCH_SIZE = 20;
export const DEFAULT_RATE_LIMIT_MS = 100;

const isCleanId = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value === value.trim();

const invalidEventId = (providerPaymentId: string, refund: ProviderRefund) => {
  const digest = createHash('sha256')
    .update(JSON.stringify(refund))
    .digest('hex')
    .slice(0, 16);
  return `refund-fetch-invalid:${providerPaymentId}:${digest}`;
};

export type RecordProviderRefundsResult = {
  recorded: number;
  rejected: number;
};

// Records each Razorpay refund for a payment without inventing missing
// fields. Event ids are fixed per refund and status so repeats are no-ops;
// malformed entries are still routed through validateRefundEvidence so an
// exception is recorded rather than dropped or collided.
export const recordProviderRefunds = async (
  context: Pick<AppContext, 'db' | 'now'>,
  providerPaymentId: string,
  refunds: ProviderRefund[],
): Promise<RecordProviderRefundsResult> => {
  let recorded = 0;
  let rejected = 0;
  for (const refund of refunds) {
    const normalizedStatus =
      typeof refund.status === 'string'
        ? refund.status.trim().toLowerCase()
        : '';
    const mappedEvent = REFUND_EVENT_FOR_STATUS[normalizedStatus];
    const belongsToPayment =
      refund.paymentId === undefined ||
      refund.paymentId === null ||
      refund.paymentId === providerPaymentId;
    const eventType = mappedEvent ?? 'refund.created';
    const eventId =
      mappedEvent && belongsToPayment && isCleanId(refund.id)
        ? `refund-fetch:${refund.id}:${normalizedStatus}`
        : invalidEventId(providerPaymentId, refund);

    const result = await applyPaymentEvent(context, {
      provider: PAYMENT_PROVIDER.razorpay,
      source: EVENT_SOURCE.fetch,
      eventId,
      eventType,
      providerPaymentId,
      providerOrderId: null,
      amountPaise: null,
      currency: null,
      payload: {
        refund_id: refund.id ?? null,
        status: refund.status ?? null,
      },
      refund: {
        id: refund.id,
        // Never allow a refund object belonging to another Razorpay payment
        // fetched under this payment's endpoint to mutate another payment
        paymentId: belongsToPayment ? (refund.paymentId ?? null) : null,
        amountPaise: refund.amountPaise,
        currency: refund.currency ?? null,
        receipt: refund.receipt ?? null,
        status: refund.status,
      },
    });
    if (result.stored && result.outcome === EVENT_OUTCOME.applied) {
      recorded += 1;
    } else if (
      (result.stored && result.outcome === EVENT_OUTCOME.rejectedMismatch) ||
      (!result.stored &&
        (await findPaymentEventOutcome(
          context.db,
          PAYMENT_PROVIDER.razorpay,
          eventId,
        )) === EVENT_OUTCOME.rejectedMismatch)
    ) {
      rejected += 1;
    }
  }
  return { recorded, rejected };
};

export type RefundedCapturesOptions = {
  dailyBatchSize?: number;
  historicalBatchSize?: number;
  rateLimitMs?: number;
  forceDaily?: boolean;
  forceHistorical?: boolean;
};

export type RefundedCapturesResult = {
  // Payments whose Razorpay refunds were read and recorded
  reconciled: number;
  // Daily 90-day and historical paginated discovery counts
  dailyChecked: number;
  historicalChecked: number;
  // Razorpay could not be read; tried again next run
  skipped: number;
  // Confirmed seats now flagged because their payment was refunded in full
  flagged: number;
  // Quarantined payments given another look (at most once a week each)
  quarantineRetried: number;
};

export const sleep = (ms: number) =>
  ms > 0 ? new Promise<void>(resolve => setTimeout(resolve, ms)) : undefined;

// A payment whose refunds keep failing to sync stops blocking the sweeps:
// after this many consecutive failures it is quarantined (and shown to
// staff) instead of being retried for ever. A rejected sync (the provider
// sent malformed or foreign refund data) is deterministic, so it counts at
// once; an unreadable one (Razorpay unreachable) must also have been failing
// for a day, so an outage never quarantines healthy payments.
export const REFUND_SYNC_MAX_ATTEMPTS = 5;
const UNREADABLE_QUARANTINE_AFTER_MS = DAY_MS;

export type RefundSyncOutcome =
  | 'synced'
  | 'rejected'
  | 'failed'
  // Failed again and has now been given up on: no longer retried
  | 'quarantined';

// A quarantined payment is looked at again, slowly: at most once a week, a
// handful per run, through the same sync. A clean read lifts the quarantine;
// another failure only refreshes it (no second audit row).
export const QUARANTINE_RETRY_INTERVAL_MS = 7 * DAY_MS;
export const QUARANTINE_RETRY_BATCH_SIZE = 20;

const failRefundSync = async (
  context: Pick<AppContext, 'db' | 'now'>,
  paymentId: string,
  providerPaymentId: string,
  kind: 'REJECTED' | 'UNREADABLE',
): Promise<RefundSyncOutcome> => {
  const now = context.now();
  const failure = await recordReconciliationFailure(context.db, {
    paymentId,
    task: RECONCILIATION_TASK.refundSync,
    error: kind,
    at: now.toISOString(),
  });
  const giveUp =
    !failure.quarantined &&
    failure.attempts >= REFUND_SYNC_MAX_ATTEMPTS &&
    (kind === 'REJECTED' ||
      now.getTime() - failure.firstFailedAt.getTime() >=
        UNREADABLE_QUARANTINE_AFTER_MS);
  if (
    giveUp &&
    (await quarantineReconciliation(
      context.db,
      paymentId,
      RECONCILIATION_TASK.refundSync,
      now.toISOString(),
    ))
  ) {
    logger.error('payments.refund_sync_quarantined', {
      paymentId,
      providerPaymentId,
      attempts: failure.attempts,
      error: kind,
    });
    await recordAudit(context.db, {
      actor: null,
      action: AUDIT_ACTION.reconciliationQuarantined,
      entityType: 'payment',
      entityId: paymentId,
      details: {
        task: RECONCILIATION_TASK.refundSync,
        attempts: failure.attempts,
        error: kind,
        providerPaymentId,
      },
      at: now,
    });
    return 'quarantined';
  }
  if (failure.quarantined) return 'quarantined';
  return kind === 'REJECTED' ? 'rejected' : 'failed';
};

export const syncPaymentRefundsFromGateway = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  paymentId: string,
  providerPaymentId: string,
): Promise<RefundSyncOutcome> => {
  let refunds: ProviderRefund[] | null;
  try {
    refunds = await gateway.fetchPaymentRefunds(providerPaymentId);
  } catch {
    refunds = null;
  }
  if (refunds === null) {
    return failRefundSync(context, paymentId, providerPaymentId, 'UNREADABLE');
  }

  const recorded = await recordProviderRefunds(
    context,
    providerPaymentId,
    refunds,
  );
  if (recorded.rejected > 0) {
    // Malformed provider refund payload: do not mark cleanly synced so
    // SEAT_CONFIRMED cannot rely on incomplete reconciliation, and count
    // it as an attempt (never "reconciled")
    return failRefundSync(context, paymentId, providerPaymentId, 'REJECTED');
  }
  const at = context.now().toISOString();
  await upsertPaymentRefundSync(context.db, {
    paymentId,
    syncedAt: at,
    refundsFound: refunds.length,
  });
  await clearReconciliationFailures(
    context.db,
    paymentId,
    RECONCILIATION_TASK.refundSync,
    at,
  );
  return 'synced';
};

const isDueForSweep = (
  cursor: Awaited<ReturnType<typeof getFinanceJobCursor>>,
  now: Date,
  intervalMs: number,
  force: boolean,
) => {
  if (force || !cursor || cursor.cursorPaymentId !== null) return true;
  if (!cursor.lastRunAt) return true;
  return now.getTime() - new Date(cursor.lastRunAt).getTime() >= intervalMs;
};

const runCursorTier = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  params: {
    jobName: string;
    batchSize: number;
    rateLimitMs: number;
    force: boolean;
    intervalMs: number;
    fetchPage: (cursor: {
      cursorPaidAt: string | null;
      cursorPaymentId: string | null;
      limit: number;
    }) => Promise<
      Array<{ id: string; providerPaymentId: string; paidAt: string }>
    >;
  },
): Promise<{ checked: number; skipped: number }> => {
  const now = context.now();
  const nowIso = now.toISOString();
  const cursor = await getFinanceJobCursor(context.db, params.jobName);
  if (
    params.batchSize <= 0 ||
    !isDueForSweep(cursor, now, params.intervalMs, params.force)
  ) {
    return { checked: 0, skipped: 0 };
  }

  const rows = await params.fetchPage({
    cursorPaidAt: cursor?.cursorPaidAt ?? null,
    cursorPaymentId: cursor?.cursorPaymentId ?? null,
    limit: params.batchSize,
  });

  let checked = 0;
  let skipped = 0;
  let failedOnRow = false;
  let checkpoint: { paidAt: string; id: string } | null = null;

  for (let i = 0; i < rows.length; i += 1) {
    if (i > 0) await sleep(params.rateLimitMs);
    const row = rows[i];
    const outcome = await syncPaymentRefundsFromGateway(
      context,
      gateway,
      row.id,
      row.providerPaymentId,
    );
    if (outcome === 'failed' || outcome === 'rejected') {
      skipped += 1;
      failedOnRow = true;
      // Stop advancing cursor past the first failure so the failed payment is
      // retried on the next run rather than skipped; each retry is counted,
      // and after REFUND_SYNC_MAX_ATTEMPTS it is quarantined (below)
      break;
    }
    if (outcome === 'quarantined') {
      // Given up on (visible to staff): the sweep moves past it
      skipped += 1;
      checkpoint = { paidAt: row.paidAt, id: row.id };
      continue;
    }
    checked += 1;
    checkpoint = { paidAt: row.paidAt, id: row.id };
  }

  if (failedOnRow) {
    // Preserve prior cursor if the very first item failed; otherwise save
    // up to the last consecutive succeeded item so it isn't repeated
    await upsertFinanceJobCursor(context.db, {
      jobName: params.jobName,
      cursorPaidAt: checkpoint
        ? checkpoint.paidAt
        : (cursor?.cursorPaidAt ?? null),
      cursorPaymentId: checkpoint
        ? checkpoint.id
        : (cursor?.cursorPaymentId ?? null),
      lastRunAt: cursor?.lastRunAt ?? null,
      updatedAt: nowIso,
    });
  } else if (rows.length < params.batchSize) {
    // Full pass complete: reset keyset cursor and mark lastRunAt
    await upsertFinanceJobCursor(context.db, {
      jobName: params.jobName,
      cursorPaidAt: null,
      cursorPaymentId: null,
      lastRunAt: nowIso,
      updatedAt: nowIso,
    });
  } else {
    // More pages remain: persist checkpoint without marking cycle finished
    await upsertFinanceJobCursor(context.db, {
      jobName: params.jobName,
      cursorPaidAt: checkpoint!.paidAt,
      cursorPaymentId: checkpoint!.id,
      lastRunAt: cursor?.lastRunAt ?? null,
      updatedAt: nowIso,
    });
  }

  return { checked, skipped };
};

// Reconciles provider refunds across urgent capture-after-refund cases plus
// two-tier missed-refund discovery (daily 90d window + paginated historical
// confirmed seats), then flags any fully refunded confirmed seats for staff.
export const reconcileRefundedCaptures = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  options: RefundedCapturesOptions = {},
): Promise<RefundedCapturesResult> => {
  const result: RefundedCapturesResult = {
    reconciled: 0,
    dailyChecked: 0,
    historicalChecked: 0,
    skipped: 0,
    flagged: 0,
    quarantineRetried: 0,
  };

  const rateLimitMs = options.rateLimitMs ?? DEFAULT_RATE_LIMIT_MS;
  const dailyBatchSize = options.dailyBatchSize ?? DEFAULT_DAILY_BATCH_SIZE;
  const historicalBatchSize =
    options.historicalBatchSize ?? DEFAULT_HISTORICAL_BATCH_SIZE;

  if (gateway.provider === PAYMENT_PROVIDER.razorpay) {
    // Urgent tier: open CAPTURED_THEN_REFUNDED and unimported UNKNOWN_PAYMENT
    const urgent = await listPaymentsAwaitingProviderRefunds(
      context.db,
      50,
      context.now(),
    );
    for (let i = 0; i < urgent.length; i += 1) {
      if (i > 0) await sleep(rateLimitMs);
      const payment = urgent[i];
      const outcome = await syncPaymentRefundsFromGateway(
        context,
        gateway,
        payment.id,
        payment.provider_payment_id,
      );
      if (outcome === 'synced') {
        result.reconciled += 1;
      } else {
        // Failed or rejected: counted as an attempt, retried after a
        // backoff, quarantined when it keeps failing
        result.skipped += 1;
      }
    }

    const cutoff90dIso = new Date(
      context.now().getTime() - RECENT_WINDOW_DAYS * DAY_MS,
    ).toISOString();

    // Tier 1: daily reconciliation of eligible PAID payments from last 90 days
    const daily = await runCursorTier(context, gateway, {
      jobName: DAILY_CURSOR_JOB,
      batchSize: dailyBatchSize,
      rateLimitMs,
      force: options.forceDaily ?? false,
      intervalMs: DAY_MS,
      fetchPage: ({ cursorPaidAt, cursorPaymentId, limit }) =>
        listRecentPaidPaymentsForRefundCheck(context.db, {
          sinceIso: cutoff90dIso,
          cursorPaidAt,
          cursorPaymentId,
          limit,
        }),
    });
    result.dailyChecked = daily.checked;
    result.skipped += daily.skipped;

    // Tier 2: bounded paginated historical sweep of older confirmed seats
    const historical = await runCursorTier(context, gateway, {
      jobName: HISTORICAL_CURSOR_JOB,
      batchSize: historicalBatchSize,
      rateLimitMs,
      force: options.forceHistorical ?? false,
      intervalMs: DAY_MS,
      fetchPage: ({ cursorPaidAt, cursorPaymentId, limit }) =>
        listOlderConfirmedPaymentsForRefundCheck(context.db, {
          beforeIso: cutoff90dIso,
          cursorPaidAt,
          cursorPaymentId,
          limit,
        }),
    });
    result.historicalChecked = historical.checked;
    result.skipped += historical.skipped;

    // Tier 3: a slow second look at quarantined payments
    const quarantined = await listQuarantinedRefundSyncsForRetry(context.db, {
      lastAttemptBefore: new Date(
        context.now().getTime() - QUARANTINE_RETRY_INTERVAL_MS,
      ).toISOString(),
      limit: QUARANTINE_RETRY_BATCH_SIZE,
    });
    for (let i = 0; i < quarantined.length; i += 1) {
      if (i > 0) await sleep(rateLimitMs);
      const outcome = await syncPaymentRefundsFromGateway(
        context,
        gateway,
        quarantined[i].id,
        quarantined[i].provider_payment_id,
      );
      result.quarantineRetried += 1;
      if (outcome === 'synced') {
        logger.info('payments.refund_sync_quarantine_lifted', {
          paymentId: quarantined[i].id,
        });
      }
    }
  }

  for (const payment of await listFullyRefundedConfirmedSeats(context.db)) {
    const flagged = await transaction(context.db, tx =>
      flagRefundAfterConfirmedSeat(
        tx,
        String(payment.id),
        context.now().toISOString(),
      ),
    );
    if (flagged) result.flagged += 1;
  }
  for (const payment of await listPartiallyRefundedConfirmedSeats(context.db)) {
    const flagged = await transaction(context.db, tx =>
      flagRefundAfterConfirmedSeat(
        tx,
        String(payment.id),
        context.now().toISOString(),
      ),
    );
    if (flagged) result.flagged += 1;
  }

  if (
    result.reconciled +
      result.dailyChecked +
      result.historicalChecked +
      result.skipped +
      result.flagged +
      result.quarantineRetried >
    0
  ) {
    logger.info('payments.refunded_captures_reconciled', result);
  }
  return result;
};
