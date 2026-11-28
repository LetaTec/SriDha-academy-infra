import { z } from 'zod';

import type { AppContext } from '../../app/context.js';
import type {
  PaymentException,
  PaymentExceptionKind,
  PaymentExceptionResolution,
  QuarantinedReconciliation,
  RetryQuarantinedReconciliationRequest,
  RetryQuarantinedReconciliationResponse,
  ResolvePaymentExceptionRequest,
} from '../../contracts/finance.js';
import {
  transaction,
  type Database,
  type DatabaseClient,
  type Row,
} from '../../db/client.js';
import { ApiError, ERROR_CODE } from '../../http/errors.js';
import { logger } from '../../logging/logger.js';
import { setEnrolmentStatus } from '../enrolments/enrolments.repository.js';
import { ENROLMENT_STATUS } from '../enrolments/enrolments.service.js';
import { AUDIT_ACTION, recordAudit } from './audit.service.js';
import { enqueuePaymentConfirmationEmails } from '../outbox/outbox.service.js';
import {
  BATCH_AVAILABILITY,
  countActiveEnrolmentsForBatch,
  lockBatchRow,
  resolveBatchAvailability,
  toDateOnly,
} from '../catalogue/catalogue.repository.js';
import type { PaymentGateway } from '../payments/gateway.js';
import { syncPaymentRefundsFromGateway } from '../payments/payments.providerRefunds.js';
import {
  countUnmatchedRefundEvents,
  findPaymentRefundSync,
  findQuarantinedRefundSync,
  hasSeatBlockingException,
  listQuarantinedReconciliations,
  summarizeRefunds,
} from '../payments/payments.repository.js';
import {
  findBatchIdOfEnrolment,
  findEnrolmentStatusForUpdate,
  findPaymentExceptionForUpdate,
  findPreRegistrationStatusForUpdate,
  findPaymentExceptionRow,
  listPaymentExceptionRows,
  lockPayment,
  markPaymentExceptionResolved,
  revokeSeat,
} from './paymentExceptions.repository.js';

// Finance staff resolve each payment exception once, with a note, and the
// resolution is audited (actor, time, reason, previous and new state, and
// the refund state it was judged on). Nothing here moves money: a refund is
// made with the existing refund workflow first. Decisions rest on the
// CURRENT state of the payment's refunds (payment_refunds), never on the
// snapshot an exception was opened with.
//
// Refund state, per payment: processed (Razorpay returned the money), pending
// (PENDING or REQUIRES_REVIEW: not final, may still succeed or fail), failed
// (never moved money; a refund.failed event is never counted as a refund).
//
// Resolution table (all resolve only an OPEN exception, once):
//
//   kind                            REFUNDED       SEAT_CONFIRMED          NO_ACTION  SEAT_REVOKED
//   CAPTURED_FOR_CONFIRMED_SEAT     processed>=amt no                      yes        no
//   CAPTURED_FOR_FULL_BATCH         processed>=amt seat waiting, no refund yes        no
//                                                  (processed or pending),
//                                                  batch open with room
//   CAPTURED_FOR_UNAVAILABLE_BATCH  processed>=amt no                      yes        no
//   CAPTURED_THEN_REFUNDED          processed>=amt see below               yes        no
//   REFUNDED_AFTER_SEAT_CONFIRMED   no             no                      yes        seat CONFIRMED, processed>=amt,
//                                                                                     no blocking exception
//   PARTIAL_REFUND_AFTER_SEAT_      no             no                      yes (only) no
//     CONFIRMED
//
// CAPTURED_THEN_REFUNDED, SEAT_CONFIRMED (the academy still holds the money):
//   processed >= amount          -> refused (the REFUNDED path)
//   any pending refund           -> refused, wait for Razorpay to settle it
//   unmatched refund events      -> refused until they are imported
//   no clean refund sync since the exception opened -> refused
//   Razorpay's refunded amount at capture (providerRefundedPaise, frozen
//   history) exceeds processed + pending + failed refunds on record
//                                -> refused (an inconsistency: inspect it in
//                                   Razorpay; not money the academy holds)
//   otherwise (every known refund FAILED, none, or only a partial one
//   processed)                   -> allowed, then the same seat, batch and
//                                   capacity gates as any seat confirmation
// The frozen details written when the exception opened (providerRefundedPaise,
// fullyRefunded) are history, not input: a refund that later failed must not
// keep the exception unresolvable.

const RESOLUTIONS = [
  'REFUNDED',
  'SEAT_CONFIRMED',
  'NO_ACTION',
  'SEAT_REVOKED',
] as const;

export const resolvePaymentExceptionSchema = z.strictObject({
  resolution: z.enum(RESOLUTIONS),
  note: z.string().trim().min(3, 'Explain what was done').max(1000),
}) satisfies z.ZodType<ResolvePaymentExceptionRequest>;

export const listPaymentExceptionsQuery = z.strictObject({
  status: z.enum(['OPEN', 'RESOLVED']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const toIso = (value: unknown) =>
  value === null || value === undefined
    ? null
    : new Date(String(value)).toISOString();

const toPaymentException = (row: Row): PaymentException => ({
  id: String(row.id),
  paymentId: String(row.payment_id),
  providerPaymentId:
    row.provider_payment_id === null ? null : String(row.provider_payment_id),
  kind: String(row.kind) as PaymentExceptionKind,
  status: String(row.status) as PaymentException['status'],
  details: (row.details ?? {}) as Record<string, unknown>,
  createdAt: toIso(row.created_at)!,
  amountPaise: Number(row.amount_paise),
  buyerEmail: row.billing_email === null ? null : String(row.billing_email),
  itemDescription:
    row.item_description === null ? null : String(row.item_description),
  resolution:
    row.resolution === null
      ? null
      : (String(row.resolution) as PaymentExceptionResolution),
  resolutionNote:
    row.resolution_note === null ? null : String(row.resolution_note),
  resolvedBy: row.resolved_by === null ? null : String(row.resolved_by),
  resolvedAt: toIso(row.resolved_at),
});

export const listPaymentExceptions = async (
  db: DatabaseClient,
  query: z.infer<typeof listPaymentExceptionsQuery>,
) =>
  (
    await listPaymentExceptionRows(
      db,
      query.status ?? null,
      query.limit,
      query.offset,
    )
  ).map(toPaymentException);

export const listQuarantined = async (
  db: DatabaseClient,
  page: { limit: number; offset: number },
): Promise<QuarantinedReconciliation[]> =>
  (await listQuarantinedReconciliations(db, page.limit, page.offset)).map(
    row => ({
      paymentId: String(row.payment_id),
      providerPaymentId:
        row.provider_payment_id === null
          ? null
          : String(row.provider_payment_id),
      task: String(row.task) as QuarantinedReconciliation['task'],
      attempts: Number(row.attempts),
      lastError: row.last_error === null ? null : String(row.last_error),
      lastAttemptAt: toIso(row.last_attempt_at)!,
      quarantinedAt: toIso(row.quarantined_at),
      amountPaise: Number(row.amount_paise),
      buyerEmail: row.billing_email === null ? null : String(row.billing_email),
    }),
  );

export const retryQuarantinedSchema = z.strictObject({
  note: z.string().trim().min(1).max(1000).optional(),
}) satisfies z.ZodType<RetryQuarantinedReconciliationRequest>;

// One Razorpay read now for a payment whose refund sync is quarantined: the
// same sync as the sweeps (a clean read lifts the quarantine, a failure
// keeps it). Audited with who asked and what came of it.
export const retryQuarantinedRefundSync = async (
  context: Pick<AppContext, 'db' | 'now'>,
  gateway: PaymentGateway,
  actor: { userId: string; role: string },
  paymentId: string,
  input: z.infer<typeof retryQuarantinedSchema>,
): Promise<RetryQuarantinedReconciliationResponse> => {
  const providerPaymentId = await findQuarantinedRefundSync(
    context.db,
    paymentId,
  );
  if (!providerPaymentId) {
    throw new ApiError(
      404,
      ERROR_CODE.notFound,
      'This payment has no quarantined refund sync to retry',
    );
  }
  const outcome = await syncPaymentRefundsFromGateway(
    context,
    gateway,
    paymentId,
    providerPaymentId,
  );
  await recordAudit(context.db, {
    actor,
    action: AUDIT_ACTION.reconciliationRetryRequested,
    entityType: 'payment',
    entityId: paymentId,
    details: {
      task: 'REFUND_SYNC',
      providerPaymentId,
      outcome,
      note: input.note ?? null,
    },
    at: context.now(),
  });
  return { paymentId, outcome, quarantined: outcome === 'quarantined' };
};

const invalidResolution = (message: string) =>
  new ApiError(400, ERROR_CODE.paymentExceptionResolutionInvalid, message);

export const resolvePaymentException = async (
  db: Database,
  id: string,
  actor: { userId: string; role: string },
  input: z.infer<typeof resolvePaymentExceptionSchema>,
  now: Date,
  emails: { webOrigin: string; financeEmails: readonly string[] },
): Promise<PaymentException> => {
  const timestamp = now.toISOString();
  await transaction(db, async tx => {
    // Lock the payment before anything else, as capture and refund
    // requests do, so a refund cannot be requested between the checks
    // below and the resolution
    const unlocked = await findPaymentExceptionRow(tx, id);
    if (unlocked) await lockPayment(tx, String(unlocked.payment_id));
    const row = await findPaymentExceptionForUpdate(tx, id);
    if (!row) {
      throw new ApiError(
        404,
        ERROR_CODE.paymentExceptionNotFound,
        'This payment exception does not exist',
      );
    }
    if (String(row.status) !== 'OPEN') {
      throw new ApiError(
        409,
        ERROR_CODE.paymentExceptionNotOpen,
        'This payment exception is already resolved',
      );
    }

    const paymentId = String(row.payment_id);
    const kind = String(row.kind);
    const amountPaise = Number(row.amount_paise);
    const refunds = await summarizeRefunds(tx, paymentId);
    const sync = await findPaymentRefundSync(tx, paymentId);
    let seatChange: Record<string, unknown> | null = null;

    if (kind === 'PARTIAL_REFUND_AFTER_SEAT_CONFIRMED') {
      // A partial refund on a confirmed seat: staff acknowledge it. The seat
      // is kept; nothing else is a valid decision
      if (input.resolution !== 'NO_ACTION') {
        throw invalidResolution(
          'A partial refund on a confirmed seat can only be acknowledged with NO_ACTION; the seat is kept',
        );
      }
    }

    if (input.resolution === 'REFUNDED') {
      if (kind === 'REFUNDED_AFTER_SEAT_CONFIRMED') {
        throw invalidResolution(
          'A confirmed seat refunded in full can only be resolved with SEAT_REVOKED or NO_ACTION',
        );
      }
      if (refunds.processed < amountPaise) {
        throw invalidResolution(
          'Refund the full payment from the refunds desk first, and resolve this once Razorpay reports the refund processed',
        );
      }
    }

    if (input.resolution === 'SEAT_CONFIRMED') {
      // A full batch, or (owner decision) a payment whose refunds did not
      // take the money back, after staff review; never a duplicate, a
      // closed batch, an unreconciled refund, or a payment refunded in full
      if (
        (kind !== 'CAPTURED_FOR_FULL_BATCH' &&
          kind !== 'CAPTURED_THEN_REFUNDED') ||
        row.enrolment_id === null
      ) {
        throw invalidResolution(
          'Only a payment for a batch that was full, or one that arrived with refunds, can have its seat confirmed',
        );
      }
      // The batch is locked like any seat change, and the seat must fit:
      // seating this student must not take the seat of someone holding
      // one now. To add a seat, raise the batch's capacity first.
      const enrolmentId = String(row.enrolment_id);
      const batchId = await findBatchIdOfEnrolment(tx, enrolmentId);
      const batch = batchId ? await lockBatchRow(tx, batchId) : null;
      const seatStatus = await findEnrolmentStatusForUpdate(tx, enrolmentId);
      if (seatStatus !== ENROLMENT_STATUS.pendingPayment) {
        throw invalidResolution(
          'This seat is no longer waiting for confirmation (another payment may have confirmed it); refund this payment instead',
        );
      }
      if (refunds.processed >= amountPaise) {
        throw invalidResolution(
          'This payment has been refunded in full; it cannot confirm a seat',
        );
      }
      if (refunds.pending > 0) {
        throw invalidResolution(
          'A refund for this payment is still pending at Razorpay; wait until it is processed or failed before deciding',
        );
      }
      if (kind === 'CAPTURED_FOR_FULL_BATCH' && refunds.processed > 0) {
        throw invalidResolution(
          'This payment has a refund; a refunded payment cannot also confirm a seat',
        );
      }
      if (kind === 'CAPTURED_THEN_REFUNDED') {
        const providerPaymentId =
          row.provider_payment_id === null
            ? null
            : String(row.provider_payment_id);
        const unmatchedEvents = providerPaymentId
          ? await countUnmatchedRefundEvents(tx, providerPaymentId)
          : 0;
        const syncedSinceException =
          sync !== null &&
          new Date(sync.syncedAt).getTime() >=
            new Date(toIso(row.created_at)!).getTime();
        if (unmatchedEvents > 0) {
          throw invalidResolution(
            'Unmatched refund events remain for this payment; wait for refund reconciliation before confirming a seat',
          );
        }
        const details = (row.details ?? {}) as Record<string, unknown>;
        if (!syncedSinceException) {
          if (details.fullyRefunded === true) {
            // History, not input: the current refunds are read first
            throw invalidResolution(
              'Razorpay reported this payment refunded in full when it was captured; wait until refund reconciliation confirms its current refunds before deciding',
            );
          }
          throw invalidResolution(
            'Provider refund reconciliation is incomplete; wait until Razorpay refunds are recorded after this exception before confirming a seat',
          );
        }
        // Razorpay said at capture that money was refunded, yet the refunds
        // on record (processed, pending or failed: a failed one still shows
        // the provider's list is consistent) do not account for it. That is
        // an inconsistency to inspect, not money the academy holds.
        const providerRefundedPaise = Number(
          details.providerRefundedPaise ?? 0,
        );
        if (
          providerRefundedPaise >
          refunds.processed + refunds.pending + refunds.failed
        ) {
          throw invalidResolution(
            'Razorpay reported a refund for this payment when it was captured, but no matching refund is on record; wait for refund reconciliation and inspect the payment in Razorpay before deciding',
          );
        }
      }
      const taken = batch
        ? await countActiveEnrolmentsForBatch(
            tx,
            String(batch.id),
            now,
            enrolmentId,
          )
        : 0;
      // The same rule as checkout and capture: open, not started, and room
      // for this seat among everyone else's
      const availability = batch
        ? resolveBatchAvailability(batch, taken, toDateOnly(now))
        : BATCH_AVAILABILITY.inactive;
      if (availability === BATCH_AVAILABILITY.full) {
        throw invalidResolution(
          'The batch is still full (confirmed seats and live holds). Raise its capacity first to add a seat',
        );
      }
      if (availability !== BATCH_AVAILABILITY.open) {
        throw invalidResolution(
          'The batch is no longer open (inactive, upcoming or already started); refund this payment instead',
        );
      }
      await setEnrolmentStatus(
        tx,
        String(row.enrolment_id),
        ENROLMENT_STATUS.confirmed,
        timestamp,
      );
      seatChange = {
        seatKind: 'ENROLMENT',
        seatId: enrolmentId,
        previousSeatStatus: ENROLMENT_STATUS.pendingPayment,
        newSeatStatus: ENROLMENT_STATUS.confirmed,
      };
      await enqueuePaymentConfirmationEmails(tx, {
        paymentId,
        webOrigin: emails.webOrigin,
        financeEmails: emails.financeEmails,
        timestamp,
      });
    }

    if (input.resolution === 'SEAT_REVOKED') {
      // Only for a confirmed seat whose payment was refunded in full: the
      // staff decision to end the student's place (it frees the seat)
      if (kind !== 'REFUNDED_AFTER_SEAT_CONFIRMED') {
        throw invalidResolution(
          'Only a confirmed seat whose payment was refunded in full can be revoked',
        );
      }
      if (refunds.processed < amountPaise) {
        throw invalidResolution(
          'This payment is no longer refunded in full; the seat cannot be revoked here',
        );
      }
      if (await hasSeatBlockingException(tx, paymentId)) {
        throw invalidResolution(
          'This payment did not confirm the student seat and cannot revoke it',
        );
      }
      const enrolmentId =
        row.enrolment_id === null ? null : String(row.enrolment_id);
      const preRegistrationId =
        row.pre_registration_id === null
          ? null
          : String(row.pre_registration_id);
      if (enrolmentId === null && preRegistrationId === null) {
        throw invalidResolution('This payment has no seat to revoke');
      }
      // The batch, then the seat, locked like every seat change; the seat
      // must still be confirmed under the lock, and exactly one row must
      // change, or nothing is resolved
      let seatStatus: string | null;
      if (enrolmentId !== null) {
        const batchId = await findBatchIdOfEnrolment(tx, enrolmentId);
        if (batchId) await lockBatchRow(tx, batchId);
        seatStatus = await findEnrolmentStatusForUpdate(tx, enrolmentId);
      } else {
        seatStatus = await findPreRegistrationStatusForUpdate(
          tx,
          preRegistrationId!,
        );
      }
      const seatChanged = new ApiError(
        409,
        ERROR_CODE.paymentExceptionSeatChanged,
        'The seat is no longer confirmed, so it was not revoked. Refresh and review it',
      );
      if (seatStatus !== ENROLMENT_STATUS.confirmed) throw seatChanged;
      const changed = await revokeSeat(tx, {
        enrolmentId,
        preRegistrationId: enrolmentId === null ? preRegistrationId : null,
        timestamp,
      });
      if (!changed) throw seatChanged;
      seatChange = {
        seatKind: enrolmentId !== null ? 'ENROLMENT' : 'PRE_REGISTRATION',
        seatId: enrolmentId ?? preRegistrationId,
        previousSeatStatus: ENROLMENT_STATUS.confirmed,
        newSeatStatus: 'CANCELLED',
      };
    }

    await markPaymentExceptionResolved(tx, {
      id,
      resolution: input.resolution,
      note: input.note,
      resolvedBy: actor.userId,
      resolvedAt: timestamp,
    });
    await recordAudit(tx, {
      actor,
      action: AUDIT_ACTION.paymentExceptionResolved,
      entityType: 'payment_exception',
      entityId: id,
      details: {
        paymentId,
        kind,
        resolution: input.resolution,
        reason: input.note,
        previousStatus: 'OPEN',
        newStatus: 'RESOLVED',
        refunds: {
          processedPaise: refunds.processed,
          pendingPaise: refunds.pending,
          failedPaise: refunds.failed,
        },
        refundSyncedAt: sync?.syncedAt ?? null,
        ...(seatChange ?? {}),
      },
      at: now,
    });
  });

  logger.info('finance.payment_exception_resolved', {
    exceptionId: id,
    resolution: input.resolution,
  });
  const resolved = await findPaymentExceptionRow(db, id);
  return toPaymentException(resolved!);
};
