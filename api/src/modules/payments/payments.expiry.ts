import type { AppContext } from '../../app/context.js';
import { transaction } from '../../db/client.js';
import { logger } from '../../logging/logger.js';
import { AUDIT_ACTION, recordAudit } from '../finance/audit.service.js';
import { PAYMENT_PROVIDER, type PaymentGateway } from './gateway.js';
import {
  applyPaymentEvent,
  EVENT_OUTCOME,
  EVENT_SOURCE,
} from './payments.lifecycle.js';
import {
  DEFAULT_RATE_LIMIT_MS,
  recordProviderRefunds,
  sleep,
  syncPaymentRefundsFromGateway,
} from './payments.providerRefunds.js';
import {
  hasAmbiguousCaptureAudit,
  listFailedPaymentsForCapture,
  listUnsettledPaymentsBefore,
  RECONCILIATION_TASK,
  recordReconciliationFailure,
  setPaymentExpired,
  touchReconciliationCheck,
  upsertPaymentRefundSync,
} from './payments.repository.js';

// Razorpay auto-captures authorised payments for up to 3 days by default,
// and a bank can report a late authorisation up to 3 days after creation.
// After this long, with a margin, no money can still arrive for an order.
export const PAYMENT_EXPIRY_AFTER_HOURS = 96;

const HOUR_MS = 60 * 60 * 1000;

type ProviderPayments = NonNullable<
  Awaited<ReturnType<PaymentGateway['fetchOrderPayments']>>
>;

// A refunded payment counts only if Razorpay says it was captured first: an
// authorisation refunded automatically was never a sale
const isCaptured = (item: ProviderPayments[number]) =>
  item.status === 'captured' ||
  (item.status === 'refunded' && item.captured === true);

const findCaptured = (providerPayments: ProviderPayments) =>
  providerPayments.find(isCaptured);

// Applies a payment Razorpay reports captured, as a capture event (the one
// path every capture takes). Refunded at Razorpay (in full or in part): its
// refunds are read before anything is decided, and if they cannot be read
// null is returned and the payment is left for the next run (never captured
// or expired on half the facts).
const applyProviderCapture = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  paymentId: string,
  captured: ProviderPayments[number],
) => {
  const refundedAtRazorpay =
    captured.status === 'refunded' || (captured.amountRefundedPaise ?? 0) > 0;
  let providerRefunds: Awaited<
    ReturnType<PaymentGateway['fetchPaymentRefunds']>
  > = [];
  if (refundedAtRazorpay) {
    try {
      providerRefunds = await gateway.fetchPaymentRefunds(captured.id);
    } catch {
      providerRefunds = null;
    }
  }
  if (providerRefunds === null) return null;
  const applied = await applyPaymentEvent(context, {
    provider: PAYMENT_PROVIDER.razorpay,
    source: EVENT_SOURCE.fetch,
    eventId: `fetch:${captured.id}:captured`,
    eventType: 'payment.captured',
    providerPaymentId: captured.id,
    providerOrderId: captured.orderId,
    amountPaise: captured.amountPaise,
    currency: captured.currency,
    // A "refunded" payment without an amount is treated as refunded in full
    providerAmountRefundedPaise: refundedAtRazorpay
      ? (captured.amountRefundedPaise ?? captured.amountPaise)
      : (captured.amountRefundedPaise ?? null),
    payload: {
      id: captured.id,
      order_id: captured.orderId,
      amount: captured.amountPaise,
      currency: captured.currency,
      status: captured.status,
      captured: captured.captured ?? null,
      amount_refunded: captured.amountRefundedPaise ?? null,
    },
  });
  if (
    refundedAtRazorpay &&
    (applied.outcome === EVENT_OUTCOME.applied ||
      applied.outcome === EVENT_OUTCOME.capturedThenRefunded)
  ) {
    const recorded =
      providerRefunds.length > 0
        ? await recordProviderRefunds(context, captured.id, providerRefunds)
        : { recorded: 0, rejected: 0 };
    if (recorded.rejected === 0) {
      await upsertPaymentRefundSync(context.db, {
        paymentId,
        syncedAt: context.now().toISOString(),
        refundsFound: providerRefunds.length,
      });
    }
  } else if (applied.outcome === EVENT_OUTCOME.capturedThenRefunded) {
    // Refund webhook or prior refund record existed even without
    // amount_refunded on the payment summary; pull provider refunds now
    await syncPaymentRefundsFromGateway(
      context,
      gateway,
      paymentId,
      captured.id,
    );
  }
  return applied;
};

// Marks abandoned payments EXPIRED, but only after asking Razorpay about
// the order: a captured payment found there is applied as a capture
// instead, and an order Razorpay cannot answer for is left for the next
// run. Test-mode payments have no provider record and simply expire.
export const expireStalePayments = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  options: { rateLimitMs?: number } = {},
) => {
  const now = context.now();
  const cutoff = new Date(now.getTime() - PAYMENT_EXPIRY_AFTER_HOURS * HOUR_MS);
  const candidates = await listUnsettledPaymentsBefore(
    context.db,
    cutoff.toISOString(),
  );
  const result = { expired: 0, captured: 0, skipped: 0 };

  for (let i = 0; i < candidates.length; i += 1) {
    // Sequential Razorpay calls are spaced, as in the refund sweeps
    if (i > 0) await sleep(options.rateLimitMs ?? DEFAULT_RATE_LIMIT_MS);
    const payment = candidates[i];
    const paymentId = String(payment.id);
    const orderId = String(payment.provider_order_id);

    if (payment.provider === PAYMENT_PROVIDER.razorpay) {
      const providerPayments = await gateway.fetchOrderPayments(orderId);
      if (providerPayments === null) {
        result.skipped += 1;
        continue;
      }

      const captured = findCaptured(providerPayments);
      if (captured) {
        const applied = await applyProviderCapture(
          context,
          gateway,
          paymentId,
          captured,
        );
        if (applied === null) {
          result.skipped += 1;
          continue;
        }
        if (applied.outcome === 'APPLIED') result.captured += 1;
        continue;
      }
    }

    const expired = await transaction(context.db, async tx => {
      const changed = await setPaymentExpired(tx, paymentId, now.toISOString());
      if (changed) {
        await recordAudit(tx, {
          actor: null,
          action: AUDIT_ACTION.paymentExpired,
          entityType: 'payment',
          entityId: paymentId,
          details: { orderId, expiredAfterHours: PAYMENT_EXPIRY_AFTER_HOURS },
          at: now,
        });
      }
      return changed;
    });
    if (expired) result.expired += 1;
  }

  logger.info('jobs.payment_expiry_finished', result);
  return result;
};

// A payment recorded FAILED may still have been captured: Razorpay documents
// that a UPI payment can fail and be retried successfully on the same order,
// and the capture webhook can be lost. Payments that failed recently (inside
// the window, but not in the last hour, when the buyer may still be retrying)
// are asked about at Razorpay at most every few hours, a bounded number per
// run. Only Razorpay's own answer is applied, through the one capture path:
// - exactly one captured payment on the order: applied as a capture;
// - more than one (or one that does not belong to the order): nothing is
//   guessed. An error is logged and the finance audit log records it, for a
//   person to settle;
// - Razorpay unreachable: counted as a failed attempt and retried later.
export const FAILED_RECHECK_WINDOW_DAYS = 7;
export const FAILED_RECHECK_MIN_AGE_MS = HOUR_MS;
export const FAILED_RECHECK_SPACING_MS = 6 * HOUR_MS;
export const FAILED_RECHECK_BATCH = 100;

export const reconcileFailedPayments = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  options: { rateLimitMs?: number } = {},
) => {
  const now = context.now();
  const result = {
    checked: 0,
    captured: 0,
    ambiguous: 0,
    skipped: 0,
  };
  if (gateway.provider !== PAYMENT_PROVIDER.razorpay) return result;

  const candidates = await listFailedPaymentsForCapture(context.db, {
    failedSince: new Date(
      now.getTime() - FAILED_RECHECK_WINDOW_DAYS * 24 * HOUR_MS,
    ).toISOString(),
    failedBefore: new Date(
      now.getTime() - FAILED_RECHECK_MIN_AGE_MS,
    ).toISOString(),
    notCheckedSince: new Date(
      now.getTime() - FAILED_RECHECK_SPACING_MS,
    ).toISOString(),
    limit: FAILED_RECHECK_BATCH,
  });

  for (let i = 0; i < candidates.length; i += 1) {
    if (i > 0) await sleep(options.rateLimitMs ?? DEFAULT_RATE_LIMIT_MS);
    const payment = candidates[i];
    const paymentId = String(payment.id);
    const orderId = String(payment.provider_order_id);
    const at = context.now().toISOString();
    const fail = async (error: string) => {
      await recordReconciliationFailure(context.db, {
        paymentId,
        task: RECONCILIATION_TASK.failedCaptureCheck,
        error,
        at,
      });
      result.skipped += 1;
    };

    let providerPayments: ProviderPayments | null;
    try {
      providerPayments = await gateway.fetchOrderPayments(orderId);
    } catch {
      providerPayments = null;
    }
    if (providerPayments === null) {
      await fail('UNREADABLE');
      continue;
    }

    const capturedPayments = providerPayments.filter(
      item => isCaptured(item) && item.orderId === orderId,
    );
    if (capturedPayments.length > 1) {
      // Rechecked every spacing, but reported once per set of captures
      const providerPaymentIds = capturedPayments.map(item => item.id).sort();
      if (
        !(await hasAmbiguousCaptureAudit(
          context.db,
          paymentId,
          providerPaymentIds,
        ))
      ) {
        logger.error('payments.failed_payment_ambiguous_captures', {
          paymentId,
          providerOrderId: orderId,
          providerPaymentIds,
        });
        await recordAudit(context.db, {
          actor: null,
          action: AUDIT_ACTION.duplicateCaptureOnOrder,
          entityType: 'payment',
          entityId: paymentId,
          details: {
            providerOrderId: orderId,
            providerPaymentIds,
            paymentStatus: 'FAILED',
            note: 'More than one captured payment on an order recorded as failed; nothing was applied',
          },
          at: now,
        });
      }
      result.ambiguous += 1;
      await fail('AMBIGUOUS');
      continue;
    }

    const [captured] = capturedPayments;
    if (!captured) {
      await touchReconciliationCheck(
        context.db,
        paymentId,
        RECONCILIATION_TASK.failedCaptureCheck,
        at,
      );
      result.checked += 1;
      continue;
    }

    const applied = await applyProviderCapture(
      context,
      gateway,
      paymentId,
      captured,
    );
    if (applied === null) {
      await fail('REFUNDS_UNREADABLE');
      continue;
    }
    await touchReconciliationCheck(
      context.db,
      paymentId,
      RECONCILIATION_TASK.failedCaptureCheck,
      at,
    );
    result.checked += 1;
    if (applied.outcome === EVENT_OUTCOME.applied) {
      result.captured += 1;
      logger.warn('payments.failed_payment_captured', {
        paymentId,
        providerPaymentId: captured.id,
      });
    } else if (applied.outcome === EVENT_OUTCOME.rejectedMismatch) {
      logger.error('payments.failed_payment_capture_mismatch', {
        paymentId,
        providerPaymentId: captured.id,
      });
    }
  }

  if (result.checked + result.skipped + result.ambiguous > 0) {
    logger.info('jobs.failed_payment_reconciliation_finished', result);
  }
  return result;
};
