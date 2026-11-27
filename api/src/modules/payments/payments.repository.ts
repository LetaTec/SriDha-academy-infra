import type { DatabaseClient, Row } from '../../db/client.js';
import { lockBatchRow } from '../catalogue/catalogue.repository.js';

// Every SQL statement for payments and pre-registrations

// A batch with the topic it belongs to and the topic's fee
export const findBatchForPurchase = (db: DatabaseClient, batchId: string) =>
  db.get<Row>(
    `SELECT b.id, b.name, b.schedule_label, t.id AS t_id, t.title AS t_title,
            t.level AS t_level, t.price_paise AS t_price_paise
     FROM batches b JOIN topics t ON t.id = b.topic_id WHERE b.id = $1`,
    [batchId],
  );

// A topic with its fee and how many batches it has published
export const findTopicForPreRegistration = (
  db: DatabaseClient,
  topicId: string,
) =>
  db.get<Row>(
    `SELECT t.id AS t_id, t.title AS t_title, t.level AS t_level,
            t.price_paise AS t_price_paise,
            (SELECT COUNT(*) FROM batches b WHERE b.topic_id = t.id) AS batch_count
     FROM topics t WHERE t.id = $1`,
    [topicId],
  );

// Pre-registrations

export const findPreRegistration = (
  db: DatabaseClient,
  userId: string,
  topicId: string,
) =>
  db.get<{ id: string; status: string }>(
    'SELECT id, status FROM pre_registrations WHERE user_id = $1 AND topic_id = $2',
    [userId, topicId],
  );

export const insertPreRegistration = (
  db: DatabaseClient,
  preRegistration: {
    id: string;
    userId: string;
    topicId: string;
    status: string;
    timestamp: string;
  },
) =>
  db.query(
    `INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [
      preRegistration.id,
      preRegistration.userId,
      preRegistration.topicId,
      preRegistration.status,
      preRegistration.timestamp,
    ],
  );

export const setPreRegistrationStatus = (
  db: DatabaseClient,
  preRegistrationId: string,
  status: string,
  timestamp: string,
) =>
  db.query(
    'UPDATE pre_registrations SET status = $1, updated_at = $2 WHERE id = $3',
    [status, timestamp, preRegistrationId],
  );

// The student's pre-registrations with their topic, newest first
export const listPreRegistrationRows = (
  db: DatabaseClient,
  userId: string,
  excludedStatus: string,
) =>
  db.all<Row>(
    `SELECT r.id, r.status, r.created_at, t.id AS t_id, t.title AS t_title,
            t.level AS t_level, t.price_paise AS t_price_paise,
            t.price_tax_label AS t_price_tax_label
     FROM pre_registrations r JOIN topics t ON t.id = r.topic_id
     WHERE r.user_id = $1 AND r.status <> $2
     ORDER BY r.created_at DESC`,
    [userId, excludedStatus],
  );

// Payments

export type NewPayment = {
  id: string;
  userId: string;
  enrolmentId: string | null;
  preRegistrationId: string | null;
  amountPaise: number;
  currency: string;
  provider: string;
  providerOrderId: string;
  status: string;
  billingName: string;
  billingEmail: string;
  billingMobile: string;
  billingState: string;
  billingCity: string;
  customerType: string;
  addressLine1: string;
  addressLine2: string | null;
  pinCode: string;
  billingStateCode: string;
  businessLegalName: string | null;
  gstin: string | null;
  gstinStateCode: string | null;
  gstinCheck: string | null;
  purchaseOrderReference: string | null;
  itemDescription: string;
  itemTopicId: string;
  itemBatchId: string | null;
  unitPricePaise: number;
  timestamp: string;
};

// A new payment's tax treatment is PENDING_CONFIGURATION (the column's
// default) until an approved tax rule exists
export const insertPayment = (db: DatabaseClient, payment: NewPayment) =>
  db.query(
    `INSERT INTO payments (id, user_id, enrolment_id, pre_registration_id, amount_paise, currency,
       provider, provider_order_id, status, billing_name, billing_email, billing_mobile,
       billing_state, billing_city, customer_type, address_line1, address_line2,
       pin_code, billing_state_code, business_legal_name, gstin, gstin_state_code,
       gstin_check, purchase_order_reference, item_description, item_topic_id,
       item_batch_id, unit_price_paise, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
       $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $29)`,
    [
      payment.id,
      payment.userId,
      payment.enrolmentId,
      payment.preRegistrationId,
      payment.amountPaise,
      payment.currency,
      payment.provider,
      payment.providerOrderId,
      payment.status,
      payment.billingName,
      payment.billingEmail,
      payment.billingMobile,
      payment.billingState,
      payment.billingCity,
      payment.customerType,
      payment.addressLine1,
      payment.addressLine2,
      payment.pinCode,
      payment.billingStateCode,
      payment.businessLegalName,
      payment.gstin,
      payment.gstinStateCode,
      payment.gstinCheck,
      payment.purchaseOrderReference,
      payment.itemDescription,
      payment.itemTopicId,
      payment.itemBatchId,
      payment.unitPricePaise,
      payment.timestamp,
    ],
  );

export const findPaymentById = (db: DatabaseClient, paymentId: string) =>
  db.get<Row>('SELECT * FROM payments WHERE id = $1', [paymentId]);

// Adds a passwordless student record for a billing email seen for the
// first time; an email that already has one is left as it is
export const insertBuyerIfNew = (
  db: DatabaseClient,
  buyer: { id: string; email: string; role: string; timestamp: string },
) =>
  db.query(
    `INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
     VALUES ($1, $2, NULL, $3, $4, $4)
     ON CONFLICT DO NOTHING`,
    [buyer.id, buyer.email, buyer.role, buyer.timestamp],
  );

export const findPaymentByOrderId = (db: DatabaseClient, orderId: string) =>
  db.get<Row>('SELECT * FROM payments WHERE provider_order_id = $1', [orderId]);

export const setPaymentPaid = (
  db: DatabaseClient,
  paymentId: string,
  status: string,
  providerPaymentId: string,
  timestamp: string,
) =>
  db.query(
    `UPDATE payments SET status = $1, provider_payment_id = $2, updated_at = $3,
       paid_at = $3, paid_at_estimated = false
     WHERE id = $4`,
    [status, providerPaymentId, timestamp, paymentId],
  );

// The payment row locked for this transaction, so concurrent webhooks and
// browser confirmations for the same payment are applied one at a time
export const findPaymentByIdForUpdate = (
  db: DatabaseClient,
  paymentId: string,
) =>
  db.get<Row>('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [paymentId]);

export const findPaymentByOrderIdForUpdate = (
  db: DatabaseClient,
  orderId: string,
) =>
  db.get<Row>(
    'SELECT * FROM payments WHERE provider_order_id = $1 FOR UPDATE',
    [orderId],
  );

export const setPaymentAuthorized = (
  db: DatabaseClient,
  paymentId: string,
  providerPaymentId: string | null,
  timestamp: string,
) =>
  db.query(
    `UPDATE payments SET status = 'AUTHORIZED',
       provider_payment_id = COALESCE($2, provider_payment_id),
       authorized_at = COALESCE(authorized_at, $3), updated_at = $3
     WHERE id = $1`,
    [paymentId, providerPaymentId, timestamp],
  );

export const setPaymentFailed = (
  db: DatabaseClient,
  payment: {
    id: string;
    providerPaymentId: string | null;
    failureCode: string | null;
    failureReason: string | null;
  },
  timestamp: string,
) =>
  db.query(
    `UPDATE payments SET status = 'FAILED',
       provider_payment_id = COALESCE($2, provider_payment_id),
       failure_code = $3, failure_reason = $4, failed_at = $5, updated_at = $5
     WHERE id = $1`,
    [
      payment.id,
      payment.providerPaymentId,
      payment.failureCode,
      payment.failureReason,
      timestamp,
    ],
  );

// The seat a payment is for (an enrolment or a pre-registration)
// Locks the seat a captured payment is for, and returns its status and,
// for a batch seat, the locked batch row. The caller already holds the
// payment row; this takes the batch, then the seat, the same order as
// checkout (which takes the batch, then the seat, and never a payment), so
// two captures for one seat, or a capture and a checkout for one batch,
// run one after the other without deadlocking.
export const lockSeatForCapture = async (
  tx: DatabaseClient,
  payment: { enrolmentId: string | null; preRegistrationId: string | null },
) => {
  if (payment.enrolmentId) {
    const seat = await tx.get<{ batch_id: string }>(
      'SELECT batch_id FROM enrolments WHERE id = $1',
      [payment.enrolmentId],
    );
    const batch = seat ? await lockBatchRow(tx, String(seat.batch_id)) : null;
    const locked = await tx.get<{ status: string }>(
      'SELECT status FROM enrolments WHERE id = $1 FOR UPDATE',
      [payment.enrolmentId],
    );
    return { status: locked ? String(locked.status) : null, batch };
  }
  const locked = await tx.get<{ status: string }>(
    'SELECT status FROM pre_registrations WHERE id = $1 FOR UPDATE',
    [payment.preRegistrationId],
  );
  return { status: locked ? String(locked.status) : null, batch: null };
};

// A seat's status, locked until the transaction ends (call after the
// batch lock), and whether a payment captured for it is still waiting for
// staff (an open payment exception). Once staff resolve it, the buyer may
// check out again.
export const findSeatForRenewal = async (
  tx: DatabaseClient,
  enrolmentId: string,
) => {
  const seat = await tx.get<{ status: string }>(
    'SELECT status FROM enrolments WHERE id = $1 FOR UPDATE',
    [enrolmentId],
  );
  const underReview = await tx.get<{ id: string }>(
    `SELECT x.id FROM payment_exceptions x
     JOIN payments p ON p.id = x.payment_id
     WHERE p.enrolment_id = $1 AND x.status = 'OPEN'
     LIMIT 1`,
    [enrolmentId],
  );
  return {
    status: seat ? String(seat.status) : null,
    hasPaymentUnderReview: Boolean(underReview),
  };
};

// The status of the seat or pre-registration a payment is for
export const findPaymentSeatStatus = async (
  db: DatabaseClient,
  paymentId: string,
) => {
  const row = await db.get<{ status: string | null }>(
    `SELECT COALESCE(e.status, r.status) AS status
     FROM payments p
     LEFT JOIN enrolments e ON e.id = p.enrolment_id
     LEFT JOIN pre_registrations r ON r.id = p.pre_registration_id
     WHERE p.id = $1`,
    [paymentId],
  );
  return row?.status ? String(row.status) : null;
};

// Refunds on record for a payment: processed, and any that did not fail
export const sumPaymentRefunds = async (
  db: DatabaseClient,
  paymentId: string,
) => {
  const row = await db.get<{
    processed: string | number | null;
    active: string | number | null;
  }>(
    `SELECT
       COALESCE(SUM(amount_paise) FILTER (WHERE status = 'PROCESSED'), 0) AS processed,
       COALESCE(SUM(amount_paise) FILTER (WHERE status <> 'FAILED'), 0) AS active
     FROM payment_refunds WHERE payment_id = $1`,
    [paymentId],
  );
  return {
    processed: Number(row?.processed ?? 0),
    active: Number(row?.active ?? 0),
  };
};

// Refund webhooks that arrived before this payment was known by its
// Razorpay id (stored as UNKNOWN_PAYMENT, matched by that id) and have
// not yet been imported into payment_refunds
export const countUnmatchedRefundEvents = async (
  db: DatabaseClient,
  providerPaymentId: string,
) =>
  Number(
    (
      await db.get<{ n: string | number }>(
        `SELECT COUNT(*) AS n FROM payment_events e
         WHERE e.provider_payment_id = $1
           AND e.event_type IN ('refund.created', 'refund.processed', 'refund.failed')
           AND e.outcome = 'UNKNOWN_PAYMENT'
           AND (
             e.payload->'refund'->>'id' IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM payment_refunds r
               WHERE r.provider_refund_id = e.payload->'refund'->>'id'
             )
           )`,
        [providerPaymentId],
      )
    )?.n ?? 0,
  );

// The seat a payment is for and its status (enrolment or pre-registration)
export const findSeatOfPayment = async (
  db: DatabaseClient,
  paymentId: string,
) =>
  db.get<{
    status: string | null;
    amount_paise: string | number;
    payment_status: string;
    provider_payment_id: string | null;
  }>(
    `SELECT COALESCE(e.status, r.status) AS status, p.amount_paise,
            p.status AS payment_status, p.provider_payment_id
     FROM payments p
     LEFT JOIN enrolments e ON e.id = p.enrolment_id
     LEFT JOIN pre_registrations r ON r.id = p.pre_registration_id
     WHERE p.id = $1`,
    [paymentId],
  );

// Paid payments refunded in full whose seat is still confirmed and not yet
// flagged for staff
// Payments whose payment-exception history proves this payment itself did
// not confirm the seat it points to (for example a duplicate payment for
// an already-confirmed seat, or a capture into a full/unavailable batch not
// later resolved as SEAT_CONFIRMED). Never flag those for confirmed-seat
// revocation or let SEAT_REVOKED cancel another payment's confirmed seat.
const SEAT_BLOCKED_EXCEPTION_CLAUSE = `EXISTS (
  SELECT 1 FROM payment_exceptions b
  WHERE b.payment_id = p.id
    AND b.kind IN (
      'CAPTURED_FOR_CONFIRMED_SEAT',
      'CAPTURED_FOR_FULL_BATCH',
      'CAPTURED_FOR_UNAVAILABLE_BATCH',
      'CAPTURED_THEN_REFUNDED'
    )
    AND (b.status = 'OPEN' OR b.resolution IS DISTINCT FROM 'SEAT_CONFIRMED')
)`;

export const hasSeatBlockingException = async (
  db: DatabaseClient,
  paymentId: string,
): Promise<boolean> =>
  Boolean(
    await db.get<{ found: number }>(
      `SELECT 1 AS found FROM payments p
       WHERE p.id = $1 AND ${SEAT_BLOCKED_EXCEPTION_CLAUSE}
       LIMIT 1`,
      [paymentId],
    ),
  );

export const listFullyRefundedConfirmedSeats = (db: DatabaseClient) =>
  db.all<{ id: string; provider_payment_id: string | null }>(
    `SELECT p.id, p.provider_payment_id FROM payments p
     LEFT JOIN enrolments e ON e.id = p.enrolment_id
     LEFT JOIN pre_registrations r ON r.id = p.pre_registration_id
     WHERE p.status = 'PAID'
       AND COALESCE(e.status, r.status) = 'CONFIRMED'
       AND NOT ${SEAT_BLOCKED_EXCEPTION_CLAUSE}
       AND (SELECT COALESCE(SUM(f.amount_paise), 0) FROM payment_refunds f
            WHERE f.payment_id = p.id AND f.status = 'PROCESSED') >= p.amount_paise
       AND NOT EXISTS (SELECT 1 FROM payment_exceptions x
                       WHERE x.payment_id = p.id
                         AND x.kind = 'REFUNDED_AFTER_SEAT_CONFIRMED')
     ORDER BY p.paid_at
     LIMIT 200`,
  );

// Payments needing immediate provider refund import: open
// CAPTURED_THEN_REFUNDED exceptions not yet synced since creation, or paid
// payments with unimported UNKNOWN_PAYMENT refund webhooks (closing the
// concurrent capture/refund race without starving newer cases).
export const listPaymentsAwaitingProviderRefunds = (
  db: DatabaseClient,
  limit = 50,
) =>
  db.all<{ id: string; provider_payment_id: string }>(
    `SELECT DISTINCT p.id, p.provider_payment_id, p.created_at
     FROM payments p
     WHERE p.status = 'PAID'
       AND p.provider = 'RAZORPAY'
       AND p.provider_payment_id IS NOT NULL
       AND (
         EXISTS (
           SELECT 1 FROM payment_exceptions x
           WHERE x.payment_id = p.id
             AND x.kind = 'CAPTURED_THEN_REFUNDED'
             AND x.status = 'OPEN'
             AND NOT EXISTS (
               SELECT 1 FROM payment_refund_syncs s
               WHERE s.payment_id = p.id
                 AND s.synced_at >= x.created_at
             )
         )
         OR EXISTS (
           SELECT 1 FROM payment_events e
           WHERE e.provider_payment_id = p.provider_payment_id
             AND e.event_type IN ('refund.created', 'refund.processed', 'refund.failed')
             AND e.outcome = 'UNKNOWN_PAYMENT'
             AND (
               e.payload->'refund'->>'id' IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM payment_refunds r
                 WHERE r.provider_refund_id = e.payload->'refund'->>'id'
               )
             )
         )
       )
     ORDER BY p.created_at ASC
     LIMIT $1`,
    [limit],
  );

export type FinanceJobCursor = {
  jobName: string;
  cursorPaidAt: string | null;
  cursorPaymentId: string | null;
  lastRunAt: string | null;
};

export const getFinanceJobCursor = async (
  db: DatabaseClient,
  jobName: string,
): Promise<FinanceJobCursor | null> => {
  const row = await db.get<Row>(
    'SELECT * FROM finance_job_cursors WHERE job_name = $1',
    [jobName],
  );
  if (!row) return null;
  return {
    jobName: String(row.job_name),
    cursorPaidAt: row.cursor_paid_at
      ? new Date(String(row.cursor_paid_at)).toISOString()
      : null,
    cursorPaymentId:
      row.cursor_payment_id === null ? null : String(row.cursor_payment_id),
    lastRunAt: row.last_run_at
      ? new Date(String(row.last_run_at)).toISOString()
      : null,
  };
};

export const upsertFinanceJobCursor = (
  db: DatabaseClient,
  cursor: FinanceJobCursor & { updatedAt: string },
) =>
  db.query(
    `INSERT INTO finance_job_cursors
       (job_name, cursor_paid_at, cursor_payment_id, last_run_at, updated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (job_name) DO UPDATE SET
       cursor_paid_at = EXCLUDED.cursor_paid_at,
       cursor_payment_id = EXCLUDED.cursor_payment_id,
       last_run_at = COALESCE(EXCLUDED.last_run_at, finance_job_cursors.last_run_at),
       updated_at = EXCLUDED.updated_at`,
    [
      cursor.jobName,
      cursor.cursorPaidAt,
      cursor.cursorPaymentId,
      cursor.lastRunAt,
      cursor.updatedAt,
    ],
  );

export const upsertPaymentRefundSync = (
  db: DatabaseClient,
  sync: { paymentId: string; syncedAt: string; refundsFound: number },
) =>
  db.query(
    `INSERT INTO payment_refund_syncs (payment_id, synced_at, refunds_found)
     VALUES ($1, $2, $3)
     ON CONFLICT (payment_id) DO UPDATE SET
       synced_at = EXCLUDED.synced_at,
       refunds_found = EXCLUDED.refunds_found`,
    [sync.paymentId, sync.syncedAt, sync.refundsFound],
  );

export const findPaymentRefundSync = async (
  db: DatabaseClient,
  paymentId: string,
) => {
  const row = await db.get<{ synced_at: string; refunds_found: number }>(
    'SELECT synced_at, refunds_found FROM payment_refund_syncs WHERE payment_id = $1',
    [paymentId],
  );
  return row
    ? {
        syncedAt: new Date(String(row.synced_at)).toISOString(),
        refundsFound: Number(row.refunds_found),
      }
    : null;
};

// Tier 1 (daily): eligible PAID Razorpay payments from the previous 90 days,
// ordered by keyset (paid_at, id) so progress resumes safely across batches
export const listRecentPaidPaymentsForRefundCheck = async (
  db: DatabaseClient,
  params: {
    sinceIso: string;
    cursorPaidAt: string | null;
    cursorPaymentId: string | null;
    limit: number;
  },
) =>
  (
    await db.all<{
      id: string;
      provider_payment_id: string;
      paid_at: string | Date;
    }>(
      `SELECT p.id, p.provider_payment_id, p.paid_at
       FROM payments p
       WHERE p.status = 'PAID'
         AND p.provider = 'RAZORPAY'
         AND p.provider_payment_id IS NOT NULL
         AND p.paid_at >= $1::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM payment_exceptions x
           WHERE x.payment_id = p.id
             AND x.kind = 'REFUNDED_AFTER_SEAT_CONFIRMED'
         )
         AND (
           $2::timestamptz IS NULL
           OR (p.paid_at, p.id) > ($2::timestamptz, $3::text)
         )
       ORDER BY p.paid_at ASC, p.id ASC
       LIMIT $4`,
      [
        params.sinceIso,
        params.cursorPaidAt,
        params.cursorPaymentId,
        params.limit,
      ],
    )
  ).map(row => ({
    id: String(row.id),
    providerPaymentId: String(row.provider_payment_id),
    paidAt: new Date(String(row.paid_at)).toISOString(),
  }));

// Tier 2 (historical): older PAID Razorpay payments with confirmed seats not
// yet flagged as refunded, paginated progressively via persistent cursor
export const listOlderConfirmedPaymentsForRefundCheck = async (
  db: DatabaseClient,
  params: {
    beforeIso: string;
    cursorPaidAt: string | null;
    cursorPaymentId: string | null;
    limit: number;
  },
) =>
  (
    await db.all<{
      id: string;
      provider_payment_id: string;
      paid_at: string | Date;
    }>(
      `SELECT p.id, p.provider_payment_id, p.paid_at
       FROM payments p
       LEFT JOIN enrolments e ON e.id = p.enrolment_id
       LEFT JOIN pre_registrations r ON r.id = p.pre_registration_id
       WHERE p.status = 'PAID'
         AND p.provider = 'RAZORPAY'
         AND p.provider_payment_id IS NOT NULL
         AND p.paid_at < $1::timestamptz
         AND COALESCE(e.status, r.status) = 'CONFIRMED'
         AND NOT ${SEAT_BLOCKED_EXCEPTION_CLAUSE}
         AND NOT EXISTS (
           SELECT 1 FROM payment_exceptions x
           WHERE x.payment_id = p.id
             AND x.kind = 'REFUNDED_AFTER_SEAT_CONFIRMED'
         )
         AND (
           $2::timestamptz IS NULL
           OR (p.paid_at, p.id) > ($2::timestamptz, $3::text)
         )
       ORDER BY p.paid_at ASC, p.id ASC
       LIMIT $4`,
      [
        params.beforeIso,
        params.cursorPaidAt,
        params.cursorPaymentId,
        params.limit,
      ],
    )
  ).map(row => ({
    id: String(row.id),
    providerPaymentId: String(row.provider_payment_id),
    paidAt: new Date(String(row.paid_at)).toISOString(),
  }));

export const PAYMENT_EXCEPTION_KIND = {
  capturedForConfirmedSeat: 'CAPTURED_FOR_CONFIRMED_SEAT',
  capturedForFullBatch: 'CAPTURED_FOR_FULL_BATCH',
  // The batch was no longer open (inactive, upcoming or past its start)
  capturedForUnavailableBatch: 'CAPTURED_FOR_UNAVAILABLE_BATCH',
  // Razorpay or our records show money refunded when the capture is
  // processed (fully or partly): the seat is not confirmed
  capturedThenRefunded: 'CAPTURED_THEN_REFUNDED',
  // A confirmed seat whose payment was then refunded in full: kept until
  // staff decide
  refundedAfterSeatConfirmed: 'REFUNDED_AFTER_SEAT_CONFIRMED',
} as const;

export type PaymentExceptionKind =
  (typeof PAYMENT_EXCEPTION_KIND)[keyof typeof PAYMENT_EXCEPTION_KIND];

// One exception per payment and kind; a repeat does nothing. Returns
// whether a new one was recorded.
export const insertPaymentException = async (
  tx: DatabaseClient,
  exception: {
    paymentId: string;
    providerPaymentId: string | null;
    kind: PaymentExceptionKind;
    details: Record<string, unknown>;
    createdAt: string;
  },
) => {
  const prefix = {
    [PAYMENT_EXCEPTION_KIND.capturedForConfirmedSeat]: 'pex_confirmed_seat_',
    [PAYMENT_EXCEPTION_KIND.capturedForFullBatch]: 'pex_full_batch_',
    [PAYMENT_EXCEPTION_KIND.capturedForUnavailableBatch]:
      'pex_unavailable_batch_',
    [PAYMENT_EXCEPTION_KIND.capturedThenRefunded]: 'pex_captured_refunded_',
    [PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed]:
      'pex_refunded_after_seat_',
  }[exception.kind];
  const row = await tx.get<{ id: string }>(
    `INSERT INTO payment_exceptions
       (id, payment_id, provider_payment_id, kind, details, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (payment_id, kind) DO NOTHING
     RETURNING id`,
    [
      `${prefix}${exception.paymentId}`,
      exception.paymentId,
      exception.providerPaymentId,
      exception.kind,
      JSON.stringify(exception.details),
      exception.createdAt,
    ],
  );
  return row !== null && row !== undefined;
};

export type NewPaymentEvent = {
  provider: string;
  source: string;
  eventId: string;
  eventType: string;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  amountPaise: number | null;
  currency: string | null;
  payload: unknown;
  receivedAt: string;
};

// Stores an event once. Returns the new row's id, or null when this
// provider event id was already stored (a repeated delivery)
export const insertPaymentEvent = async (
  db: DatabaseClient,
  event: NewPaymentEvent,
) => {
  const row = await db.get<{ id: string | number }>(
    `INSERT INTO payment_events (provider, source, event_id, event_type,
       provider_payment_id, provider_order_id, amount_paise, currency, payload,
       outcome, received_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'RECORDED', $10)
     ON CONFLICT (provider, event_id) DO NOTHING
     RETURNING id`,
    [
      event.provider,
      event.source,
      event.eventId,
      event.eventType,
      event.providerPaymentId,
      event.providerOrderId,
      event.amountPaise,
      event.currency,
      JSON.stringify(event.payload),
      event.receivedAt,
    ],
  );
  return row ? String(row.id) : null;
};

export const setPaymentEventOutcome = (
  db: DatabaseClient,
  eventRowId: string,
  outcome: string,
  paymentId: string | null,
) =>
  db.query(
    'UPDATE payment_events SET outcome = $2, payment_id = $3 WHERE id = $1',
    [eventRowId, outcome, paymentId],
  );

export const findPaymentEventOutcome = async (
  db: DatabaseClient,
  provider: string,
  eventId: string,
): Promise<string | null> => {
  const row = await db.get<{ outcome: string }>(
    `SELECT outcome FROM payment_events
     WHERE provider = $1 AND event_id = $2`,
    [provider, eventId],
  );
  return row ? String(row.outcome) : null;
};

export const findPaymentByProviderPaymentIdForUpdate = (
  db: DatabaseClient,
  providerPaymentId: string,
) =>
  db.get<Row>(
    'SELECT * FROM payments WHERE provider_payment_id = $1 FOR UPDATE',
    [providerPaymentId],
  );

// Refunds

// Pending and processed refunds count against a payment; failed ones do not
export const sumActiveRefunds = async (
  db: DatabaseClient,
  paymentId: string,
) => {
  const row = await db.get<{ total: string | number }>(
    `SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payment_refunds
     WHERE payment_id = $1 AND status <> 'FAILED'`,
    [paymentId],
  );
  return Number(row?.total ?? 0);
};

export const findRefundById = (db: DatabaseClient, refundId: string) =>
  db.get<Row>('SELECT * FROM payment_refunds WHERE id = $1', [refundId]);

// The one lock order for refunds, everywhere: the payment row first, then
// the refund row. The refund trigger (payment_refunds_within_captured) also
// locks the payment, so taking the refund first would invert the order
// against the webhook path and could deadlock.
export const lockRefundWithPayment = async (
  db: DatabaseClient,
  paymentId: string,
  refundId: string,
) => {
  await db.query('SELECT id FROM payments WHERE id = $1 FOR UPDATE', [
    paymentId,
  ]);
  return db.get<Row>(
    'SELECT * FROM payment_refunds WHERE id = $1 AND payment_id = $2 FOR UPDATE',
    [refundId, paymentId],
  );
};

export const findRefundByIdForUpdate = (db: DatabaseClient, refundId: string) =>
  db.get<Row>('SELECT * FROM payment_refunds WHERE id = $1 FOR UPDATE', [
    refundId,
  ]);

// A refund Razorpay has not confirmed after the grace period: a person
// must check the Razorpay dashboard. Its amount stays reserved.
export const markRefundRequiresReview = (
  db: DatabaseClient,
  refund: { id: string; reason: string },
  timestamp: string,
) =>
  db.query(
    `UPDATE payment_refunds
     SET status = 'REQUIRES_REVIEW', review_reason = $2, updated_at = $3
     WHERE id = $1 AND status = 'PENDING'`,
    [refund.id, refund.reason, timestamp],
  );

// Whether a finance exception from this source is already on record for a
// refund, so a recurring job records it once and not on every run
export const hasRefundExceptionFromSource = async (
  db: DatabaseClient,
  refundId: string,
  source: string,
) =>
  Boolean(
    await db.get<Row>(
      `SELECT id FROM finance_audit_log
       WHERE action = 'REFUND_EXCEPTION_RECORDED' AND entity_id = $1
         AND details ->> 'source' = $2
       LIMIT 1`,
      [refundId, source],
    ),
  );

// Unresolved refunds (pending or awaiting review) created before the cutoff
export const listPendingRefundsBefore = (
  db: DatabaseClient,
  cutoffIso: string,
) =>
  db.all<Row & { provider_payment_id: string | null }>(
    `SELECT r.*, p.provider_payment_id
     FROM payment_refunds r
     JOIN payments p ON p.id = r.payment_id
     WHERE r.status IN ('PENDING', 'REQUIRES_REVIEW')
       AND r.provider = 'RAZORPAY'
       AND r.created_at <= $1
     ORDER BY r.created_at ASC`,
    [cutoffIso],
  );

export const findRefundByRequestKey = (
  db: DatabaseClient,
  requestKey: string,
) =>
  db.get<Row>('SELECT * FROM payment_refunds WHERE request_key = $1', [
    requestKey,
  ]);

// The refunds a provider report may describe, by its id or by our receipt.
// Read without locking: the caller locks the payment first and then the one
// refund it settles on, so a report about another payment's refund never
// takes a lock out of order. More than one row means the report cannot be
// tied to a single refund.
export const findRefundsForProvider = (
  db: DatabaseClient,
  providerRefundId: string | null,
  receipt: string | null,
) =>
  db.all<Row>(
    `SELECT * FROM payment_refunds
     WHERE ($1::text IS NOT NULL AND provider_refund_id = $1)
        OR ($2::text IS NOT NULL AND receipt = $2)
     ORDER BY id
     LIMIT 3`,
    [providerRefundId, receipt],
  );

export type NewRefund = {
  id: string;
  paymentId: string;
  provider: string;
  providerRefundId: string | null;
  receipt: string | null;
  requestKey: string | null;
  amountPaise: number;
  currency: string;
  status: string;
  reason: string | null;
  source: string;
  requestedBy: string | null;
  timestamp: string;
};

export const insertRefund = (db: DatabaseClient, refund: NewRefund) =>
  db.query(
    `INSERT INTO payment_refunds (id, payment_id, provider, provider_refund_id,
       receipt, request_key, amount_paise, currency, status, reason, source,
       requested_by, created_at, updated_at, processed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13,
       CASE WHEN $9 = 'PROCESSED' THEN $13::timestamptz END)`,
    [
      refund.id,
      refund.paymentId,
      refund.provider,
      refund.providerRefundId,
      refund.receipt,
      refund.requestKey,
      refund.amountPaise,
      refund.currency,
      refund.status,
      refund.reason,
      refund.source,
      refund.requestedBy,
      refund.timestamp,
    ],
  );

// Records what the provider says about a refund. PROCESSED is final.
// FAILED is final except that Razorpay confirming the refund processed
// overrides it: a failure recorded here (an unclear refusal) must never
// hide money Razorpay actually returned. Nothing moves back to PENDING
// from a final state.
export const updateRefundFromProvider = (
  db: DatabaseClient,
  refund: {
    id: string;
    providerRefundId: string | null;
    status: string;
    failureReason: string | null;
  },
  timestamp: string,
) =>
  db.query(
    `UPDATE payment_refunds SET
       provider_refund_id = COALESCE($2, provider_refund_id),
       status = CASE
         WHEN status = 'PROCESSED' THEN status
         WHEN status = 'FAILED' AND $3 <> 'PROCESSED' THEN status
         ELSE $3 END,
       failure_reason = COALESCE($4, failure_reason),
       processed_at = CASE WHEN status <> 'PROCESSED' AND $3 = 'PROCESSED'
         THEN $5::timestamptz ELSE processed_at END,
       failed_at = CASE WHEN status NOT IN ('PROCESSED', 'FAILED') AND $3 = 'FAILED'
         THEN $5::timestamptz ELSE failed_at END,
       updated_at = $5
     WHERE id = $1`,
    [
      refund.id,
      refund.providerRefundId,
      refund.status,
      refund.failureReason,
      timestamp,
    ],
  );

// Disputes

export type DisputeRecord = {
  id: string;
  paymentId: string;
  provider: string;
  providerDisputeId: string;
  phase: string | null;
  status: string;
  reasonCode: string | null;
  amountPaise: number;
  amountDeductedPaise: number;
  currency: string;
  timestamp: string;
};

// The latest state Razorpay reports for a dispute
export const upsertDispute = (db: DatabaseClient, dispute: DisputeRecord) =>
  db.query(
    `INSERT INTO payment_disputes (id, payment_id, provider, provider_dispute_id,
       phase, status, reason_code, amount_paise, amount_deducted_paise,
       currency, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
     ON CONFLICT (provider_dispute_id) DO UPDATE SET
       phase = COALESCE(EXCLUDED.phase, payment_disputes.phase),
       status = EXCLUDED.status,
       reason_code = COALESCE(EXCLUDED.reason_code, payment_disputes.reason_code),
       amount_paise = EXCLUDED.amount_paise,
       amount_deducted_paise = EXCLUDED.amount_deducted_paise,
       updated_at = EXCLUDED.updated_at`,
    [
      dispute.id,
      dispute.paymentId,
      dispute.provider,
      dispute.providerDisputeId,
      dispute.phase,
      dispute.status,
      dispute.reasonCode,
      dispute.amountPaise,
      dispute.amountDeductedPaise,
      dispute.currency,
      dispute.timestamp,
    ],
  );

// Expiry

// Payments still waiting for money, created before the cutoff
export const listUnsettledPaymentsBefore = (
  db: DatabaseClient,
  cutoff: string,
) =>
  db.all<Row>(
    `SELECT id, provider, provider_order_id FROM payments
     WHERE status IN ('CREATED', 'AUTHORIZED') AND created_at < $1
     ORDER BY created_at
     LIMIT 500`,
    [cutoff],
  );

// Marks a payment expired, only if it is still waiting for money
export const setPaymentExpired = async (
  db: DatabaseClient,
  paymentId: string,
  timestamp: string,
) => {
  const result = await db.query(
    `UPDATE payments SET status = 'EXPIRED', expired_at = $2, updated_at = $2
     WHERE id = $1 AND status IN ('CREATED', 'AUTHORIZED')`,
    [paymentId, timestamp],
  );
  return (result.rowCount ?? 0) > 0;
};

// What the confirmation email needs: who paid, how much and for what
export const findPaymentConfirmationRow = (
  db: DatabaseClient,
  paymentId: string,
) =>
  db.get<Row>(
    `SELECT p.id, p.billing_name, p.billing_email, p.amount_paise,
            p.provider_payment_id, b.name AS batch_name,
            COALESCE(enrolled.title, registered.title) AS topic_title
     FROM payments p
     LEFT JOIN enrolments e ON e.id = p.enrolment_id
     LEFT JOIN batches b ON b.id = e.batch_id
     LEFT JOIN topics enrolled ON enrolled.id = b.topic_id
     LEFT JOIN pre_registrations r ON r.id = p.pre_registration_id
     LEFT JOIN topics registered ON registered.id = r.topic_id
     WHERE p.id = $1`,
    [paymentId],
  );
