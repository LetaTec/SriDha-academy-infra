import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import type { AppContext } from '../../app/context.js';
import { ERROR_CODE } from '../../http/errors.js';
import { createScriptedRazorpay } from '../../test/fakeRazorpay.js';
import {
  startTestServer,
  TEST_WEB_ORIGIN,
  type TestClient,
} from '../../test/testServer.js';
import { revokeSeat } from '../finance/paymentExceptions.repository.js';
import { signFakePayment } from '../../test/fakeRazorpay.js';
import {
  reconcileFailedPayments,
  FAILED_RECHECK_SPACING_MS,
} from './payments.expiry.js';
import {
  reconcileRefundedCaptures,
  syncPaymentRefundsFromGateway,
} from './payments.providerRefunds.js';
import {
  insertPaymentException,
  insertRefund,
  listOlderConfirmedPaymentsForRefundCheck,
  listPaymentsAwaitingProviderRefunds,
  listRecentPaidPaymentsForRefundCheck,
  PAYMENT_EXCEPTION_KIND,
} from './payments.repository.js';
import { verifyPayment } from './payments.service.js';

// Hardening of payment operations found in the Phase 3 audit: how finance
// staff resolve exceptions on the CURRENT refund state (D1), seat
// revocation (D2), failed-then-captured payments (D3), partial refunds after
// a seat is confirmed (D11), bounded reconciliation retries (D10), what
// checkout reveals (D8), the browser confirmation (D9) and webhook money
// fields (D12).

const WEBHOOK_SECRET = 'whsec_hardening';
const BATCH = 'batch_accountancy_rectification_of_errors_class_11_b2';
const PRE_REGISTER_TOPIC = 'topic_physics_ray_optics_class_12';
const FINANCE = 'finance@sridha.test';
const ORIGIN = { Origin: TEST_WEB_ORIGIN };
const HOUR_MS = 60 * 60 * 1000;
const START = new Date('2026-10-10T09:00:00Z');

const signWebhook = (body: unknown) =>
  createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex');

type Order = {
  paymentId: string;
  orderId: string;
  amountPaise: number;
  enrolmentId: string | null;
};

const startHarness = async () => {
  const fake = createScriptedRazorpay();
  const server = await startTestServer({
    paymentGateway: fake.gateway,
    razorpayWebhookSecret: WEBHOOK_SECRET,
    financeAdminEmails: [FINANCE],
  });
  let nowMs = START.getTime();
  server.clock.now = () => new Date(nowMs);
  await server.db.query('UPDATE batches SET capacity = 1000 WHERE id = $1', [
    BATCH,
  ]);
  const hook = server.createClient();
  let eventCounter = 0;
  const context = (): AppContext => ({
    db: server.db,
    config: server.config,
    mailer: null,
    now: () => new Date(nowMs),
    paymentGateway: fake.gateway,
  });

  const checkout = async (
    email: string,
    kind: 'ENROLMENT' | 'PRE_REGISTRATION' = 'ENROLMENT',
  ): Promise<Order> => {
    const response = await server
      .createClient()
      .request('POST', '/api/payments/checkout', {
        kind,
        ...(kind === 'ENROLMENT'
          ? { batchId: BATCH }
          : { topicId: PRE_REGISTER_TOPIC }),
        fullName: 'Seat Buyer',
        email,
        mobile: '+91 98765 43210',
        state: 'Rajasthan',
        city: 'Jaipur',
        customerType: 'INDIVIDUAL',
        addressLine1: '12 Civil Lines',
        pinCode: '302006',
      });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const { paymentId, provider, amount } = response.body.checkout;
    const row = await server.db.get<{ enrolment_id: string | null }>(
      'SELECT enrolment_id FROM payments WHERE id = $1',
      [paymentId],
    );
    return {
      paymentId: String(paymentId),
      orderId: String(provider.orderId),
      amountPaise: Number(amount.amountPaise),
      enrolmentId: row?.enrolment_id ? String(row.enrolment_id) : null,
    };
  };

  const webhook = async (body: unknown, eventId?: string) => {
    eventCounter += 1;
    const response = await hook.request('POST', '/api/payments/webhook', body, {
      'X-Razorpay-Signature': signWebhook(body),
      'X-Razorpay-Event-Id': eventId ?? `evt_hard_${eventCounter}`,
    });
    return response;
  };

  const capture = async (
    order: Order,
    providerPaymentId: string,
    extra: Record<string, unknown> = {},
    eventId?: string,
  ) => {
    const response = await webhook(
      {
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: providerPaymentId,
              order_id: order.orderId,
              amount: order.amountPaise,
              currency: 'INR',
              status: 'captured',
              ...extra,
            },
          },
        },
      },
      eventId,
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
  };

  const refundEvent = async (
    type: 'refund.created' | 'refund.processed' | 'refund.failed',
    refundId: string,
    providerPaymentId: string,
    amountPaise: number,
    status: 'pending' | 'processed' | 'failed',
    eventId?: string,
  ) => {
    const response = await webhook(
      {
        event: type,
        payload: {
          refund: {
            entity: {
              id: refundId,
              payment_id: providerPaymentId,
              amount: amountPaise,
              currency: 'INR',
              status,
              receipt: `rcpt_${refundId}`,
            },
          },
        },
      },
      eventId,
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
  };

  const providerRefund = (
    refundId: string,
    providerPaymentId: string,
    amountPaise: number,
    status: 'pending' | 'processed' | 'failed',
  ) => ({
    id: refundId,
    paymentId: providerPaymentId,
    amountPaise,
    currency: 'INR',
    receipt: `rcpt_${refundId}`,
    status,
  });

  const exceptions = (paymentId: string) =>
    server.db.all<{ id: string; kind: string; status: string }>(
      'SELECT id, kind, status FROM payment_exceptions WHERE payment_id = $1 ORDER BY kind',
      [paymentId],
    );

  const exceptionOf = async (paymentId: string, kind: string) => {
    const found = (await exceptions(paymentId)).find(row => row.kind === kind);
    assert.ok(found, `no ${kind} exception on ${paymentId}`);
    return found;
  };

  const seatStatus = async (paymentId: string) =>
    String(
      (
        await server.db.get<{ status: string }>(
          `SELECT COALESCE(e.status, r.status) AS status FROM payments p
           LEFT JOIN enrolments e ON e.id = p.enrolment_id
           LEFT JOIN pre_registrations r ON r.id = p.pre_registration_id
           WHERE p.id = $1`,
          [paymentId],
        )
      )?.status,
    );

  const paymentStatus = async (paymentId: string) =>
    String(
      (
        await server.db.get<{ status: string }>(
          'SELECT status FROM payments WHERE id = $1',
          [paymentId],
        )
      )?.status,
    );

  let finance: TestClient | null = null;
  const resolve = async (
    exceptionId: string,
    resolution: string,
    note = 'Reviewed by finance',
  ) => {
    finance ??= await server.signInStaff(FINANCE);
    return finance.request(
      'POST',
      `/api/finance/payment-exceptions/${exceptionId}/resolve`,
      { resolution, note },
      ORIGIN,
    );
  };

  const audit = (entityId: string) =>
    server.db.all<{ action: string; details: Record<string, any> }>(
      `SELECT action, details FROM finance_audit_log
       WHERE entity_id = $1 ORDER BY occurred_at, id`,
      [entityId],
    );

  return {
    fake,
    server,
    context,
    checkout,
    webhook,
    capture,
    refundEvent,
    providerRefund,
    exceptions,
    exceptionOf,
    seatStatus,
    paymentStatus,
    resolve,
    audit,
    advance: (ms: number) => {
      nowMs += ms;
    },
    close: () => server.close(),
  };
};

describe('payment exceptions resolve on the current refund state (D1)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  // Syncs the refunds Razorpay lists for a payment, after the exception
  const syncAfterException = async (order: Order, pid: string) => {
    h.advance(1000);
    return syncPaymentRefundsFromGateway(
      h.context(),
      h.fake.gateway,
      order.paymentId,
      pid,
    );
  };

  it('allows SEAT_CONFIRMED when early refund.created and refund.failed webhooks preceded the capture and the refund failed (variant a)', async () => {
    const order = await h.checkout('d1a@example.com');
    const pid = 'pay_d1a';
    await h.refundEvent('refund.created', 'rfnd_d1a', pid, 1000, 'pending');
    await h.refundEvent('refund.failed', 'rfnd_d1a', pid, 1000, 'failed');
    await h.capture(order, pid);
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );

    // Not yet reconciled: refused
    const early = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(early.status, 400);

    h.fake.paymentRefunds.set(pid, [
      h.providerRefund('rfnd_d1a', pid, 1000, 'failed'),
    ]);
    assert.equal(await syncAfterException(order, pid), 'synced');
    // A failed refund moved no money
    assert.deepEqual(
      await h.server.db.all(
        'SELECT status FROM payment_refunds WHERE payment_id = $1',
        [order.paymentId],
      ),
      [{ status: 'FAILED' }],
    );

    const resolved = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');

    // Audited with actor, reason, previous and new state and the refund state
    const [entry] = (await h.audit(exception.id)).filter(
      row => row.action === 'PAYMENT_EXCEPTION_RESOLVED',
    );
    assert.equal(entry.details.reason, 'Reviewed by finance');
    assert.equal(entry.details.previousStatus, 'OPEN');
    assert.equal(entry.details.newStatus, 'RESOLVED');
    assert.equal(entry.details.refunds.failedPaise, 1000);
    assert.equal(entry.details.refunds.processedPaise, 0);
    assert.equal(entry.details.previousSeatStatus, 'PENDING_PAYMENT');
    assert.equal(entry.details.newSeatStatus, 'CONFIRMED');
    const actor = await h.server.db.get<{ actor_user_id: string | null }>(
      `SELECT actor_user_id FROM finance_audit_log
       WHERE entity_id = $1 AND action = 'PAYMENT_EXCEPTION_RESOLVED'`,
      [exception.id],
    );
    assert.ok(actor?.actor_user_id);
  });

  it('allows SEAT_CONFIRMED when the capture reported a full refund that later failed (variant b)', async () => {
    const order = await h.checkout('d1b@example.com');
    const pid = 'pay_d1b';
    await h.capture(order, pid, { amount_refunded: order.amountPaise });
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    assert.equal(
      (
        await h.server.db.get<{ details: Record<string, unknown> }>(
          'SELECT details FROM payment_exceptions WHERE id = $1',
          [exception.id],
        )
      )?.details.fullyRefunded,
      true,
    );
    // History is not input, but nothing is decided before the refunds are read
    const early = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(early.status, 400);

    h.fake.paymentRefunds.set(pid, [
      h.providerRefund('rfnd_d1b', pid, order.amountPaise, 'failed'),
    ]);
    assert.equal(await syncAfterException(order, pid), 'synced');
    const resolved = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');
  });

  it('allows SEAT_CONFIRMED when a partial refund reported at capture later failed (variant c)', async () => {
    const order = await h.checkout('d1c@example.com');
    const pid = 'pay_d1c';
    await h.capture(order, pid, { amount_refunded: 1500 });
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set(pid, [
      h.providerRefund('rfnd_d1c', pid, 1500, 'failed'),
    ]);
    assert.equal(await syncAfterException(order, pid), 'synced');
    const resolved = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  });

  it('allows SEAT_CONFIRMED after a clean sync that finds no refund when the provider reported none at capture', async () => {
    const order = await h.checkout('d1none@example.com');
    const pid = 'pay_d1none';
    // The provider reported no refund at capture (the exception was opened
    // by something else, such as an early refund event that was never a
    // refund Razorpay lists); the frozen details are immutable
    await insertPaymentException(h.server.db, {
      paymentId: order.paymentId,
      providerPaymentId: pid,
      kind: PAYMENT_EXCEPTION_KIND.capturedThenRefunded,
      details: { providerRefundedPaise: 0, fullyRefunded: null },
      createdAt: h.context().now().toISOString(),
    });
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set(pid, []);
    assert.equal(await syncAfterException(order, pid), 'synced');
    const resolved = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  });

  it('refuses SEAT_CONFIRMED when the provider reported a refund at capture but a clean sync finds no refund on record', async () => {
    const order = await h.checkout('d1refuse@example.com');
    const pid = 'pay_d1refuse';
    await h.capture(order, pid, { amount_refunded: order.amountPaise });
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set(pid, []);
    assert.equal(await syncAfterException(order, pid), 'synced');
    const refused = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(refused.status, 400);
    assert.equal(
      refused.body.code,
      ERROR_CODE.paymentExceptionResolutionInvalid,
    );
    assert.match(refused.body.message, /inconsistent|Razorpay/);
    assert.equal(await h.seatStatus(order.paymentId), 'PENDING_PAYMENT');
  });

  it('refuses SEAT_CONFIRMED while a refund is pending, and after one processed in full', async () => {
    const pending = await h.checkout('d1pending@example.com');
    await h.capture(pending, 'pay_d1pending', { amount_refunded: 1500 });
    const pendingException = await h.exceptionOf(
      pending.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set('pay_d1pending', [
      h.providerRefund('rfnd_d1pending', 'pay_d1pending', 1500, 'pending'),
    ]);
    assert.equal(await syncAfterException(pending, 'pay_d1pending'), 'synced');
    const wait = await h.resolve(pendingException.id, 'SEAT_CONFIRMED');
    assert.equal(wait.status, 400);
    assert.match(wait.body.message, /still pending/);
    assert.equal(await h.seatStatus(pending.paymentId), 'PENDING_PAYMENT');

    const full = await h.checkout('d1full@example.com');
    await h.capture(full, 'pay_d1full', { amount_refunded: full.amountPaise });
    const fullException = await h.exceptionOf(
      full.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set('pay_d1full', [
      h.providerRefund(
        'rfnd_d1full',
        'pay_d1full',
        full.amountPaise,
        'processed',
      ),
    ]);
    assert.equal(await syncAfterException(full, 'pay_d1full'), 'synced');
    const refused = await h.resolve(fullException.id, 'SEAT_CONFIRMED');
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /refunded in full/);
    assert.equal(await h.seatStatus(full.paymentId), 'PENDING_PAYMENT');
  });

  it('refuses SEAT_CONFIRMED while an unmatched refund event remains, or before any sync since the exception', async () => {
    const order = await h.checkout('d1unmatched@example.com');
    const pid = 'pay_d1unmatched';
    await h.refundEvent('refund.created', 'rfnd_d1_lost', pid, 500, 'pending');
    await h.capture(order, pid);
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set(pid, []);
    assert.equal(await syncAfterException(order, pid), 'synced');
    const refused = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /Unmatched refund events/);

    // The sync happened BEFORE this exception opened: it does not count
    const stale = await h.checkout('d1stale@example.com');
    h.fake.paymentRefunds.set('pay_d1stale', []);
    await syncPaymentRefundsFromGateway(
      h.context(),
      h.fake.gateway,
      stale.paymentId,
      'pay_d1stale',
    );
    h.advance(5000);
    await h.capture(stale, 'pay_d1stale', { amount_refunded: 100 });
    const staleException = await h.exceptionOf(
      stale.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    const early = await h.resolve(staleException.id, 'SEAT_CONFIRMED');
    assert.equal(early.status, 400);
    assert.match(early.body.message, /reconciliation is incomplete/);
  });

  it('still lets a partly refunded payment confirm its seat after a clean sync (owner decision)', async () => {
    const order = await h.checkout('d1partial@example.com');
    const pid = 'pay_d1partial';
    await h.capture(order, pid, { amount_refunded: 1500 });
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    h.fake.paymentRefunds.set(pid, [
      h.providerRefund('rfnd_d1partial', pid, 1500, 'processed'),
    ]);
    assert.equal(await syncAfterException(order, pid), 'synced');
    const resolved = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
    // A partial refund on a payment staff already judged is not flagged again
    assert.deepEqual(
      (await h.exceptions(order.paymentId)).map(row => row.kind),
      ['CAPTURED_THEN_REFUNDED'],
    );
  });
});

describe('seat revocation (D2) and partial refunds after a confirmed seat (D11)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  // A confirmed seat, fully refunded at Razorpay's dashboard
  const fullyRefundedSeat = async (
    email: string,
    kind: 'ENROLMENT' | 'PRE_REGISTRATION' = 'ENROLMENT',
  ) => {
    const order = await h.checkout(email, kind);
    const pid = `pay_${randomUUID().slice(0, 8)}`;
    await h.capture(order, pid);
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');
    await h.refundEvent(
      'refund.processed',
      `rfnd_${pid}`,
      pid,
      order.amountPaise,
      'processed',
    );
    const exception = await h.exceptionOf(
      order.paymentId,
      PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed,
    );
    return { order, pid, exception };
  };

  it('revokes a confirmed seat once, audited with the seat, its kind and its previous and new status', async () => {
    const { order, exception } = await fullyRefundedSeat('d2ok@example.com');
    const response = await h.resolve(
      exception.id,
      'SEAT_REVOKED',
      'Refund verified; ending the place',
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(await h.seatStatus(order.paymentId), 'CANCELLED');
    const [entry] = (await h.audit(exception.id)).filter(
      row => row.action === 'PAYMENT_EXCEPTION_RESOLVED',
    );
    assert.equal(entry.details.seatKind, 'ENROLMENT');
    assert.equal(entry.details.seatId, order.enrolmentId);
    assert.equal(entry.details.previousSeatStatus, 'CONFIRMED');
    assert.equal(entry.details.newSeatStatus, 'CANCELLED');
    assert.equal(entry.details.reason, 'Refund verified; ending the place');

    const again = await h.resolve(exception.id, 'SEAT_REVOKED');
    assert.equal(again.status, 409);
    assert.equal(again.body.code, ERROR_CODE.paymentExceptionNotOpen);
  });

  it('revokes a confirmed pre-registration and says which kind of seat it was', async () => {
    const { order, exception } = await fullyRefundedSeat(
      'd2pre@example.com',
      'PRE_REGISTRATION',
    );
    const response = await h.resolve(exception.id, 'SEAT_REVOKED');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(await h.seatStatus(order.paymentId), 'CANCELLED');
    const [entry] = (await h.audit(exception.id)).filter(
      row => row.action === 'PAYMENT_EXCEPTION_RESOLVED',
    );
    assert.equal(entry.details.seatKind, 'PRE_REGISTRATION');
  });

  it('refuses, changes nothing and keeps the exception open when the seat is no longer confirmed', async () => {
    const { order, exception } = await fullyRefundedSeat('d2gone@example.com');
    await h.server.db.query(
      `UPDATE enrolments SET status = 'CANCELLED' WHERE id = $1`,
      [order.enrolmentId],
    );
    const response = await h.resolve(exception.id, 'SEAT_REVOKED');
    assert.equal(response.status, 409);
    assert.equal(response.body.code, ERROR_CODE.paymentExceptionSeatChanged);
    assert.deepEqual(
      (await h.exceptions(order.paymentId)).map(row => row.status),
      ['OPEN'],
    );
    assert.deepEqual(
      (await h.audit(exception.id)).filter(
        row => row.action === 'PAYMENT_EXCEPTION_RESOLVED',
      ),
      [],
    );
  });

  it('the repository reports zero or missing changes instead of succeeding', async () => {
    const { order } = await fullyRefundedSeat('d2zero@example.com');
    const at = new Date().toISOString();
    // not found, and neither id given
    assert.equal(
      await revokeSeat(h.server.db, {
        enrolmentId: 'missing',
        preRegistrationId: null,
        timestamp: at,
      }),
      false,
    );
    assert.equal(
      await revokeSeat(h.server.db, {
        enrolmentId: null,
        preRegistrationId: null,
        timestamp: at,
      }),
      false,
    );
    assert.equal(
      await revokeSeat(h.server.db, {
        enrolmentId: null,
        preRegistrationId: 'missing',
        timestamp: at,
      }),
      false,
    );
    // exactly one confirmed row changes, and only once
    const enrolmentId = String(order.enrolmentId);
    assert.equal(
      await revokeSeat(h.server.db, {
        enrolmentId,
        preRegistrationId: null,
        timestamp: at,
      }),
      true,
    );
    assert.equal(
      await revokeSeat(h.server.db, {
        enrolmentId,
        preRegistrationId: null,
        timestamp: at,
      }),
      false,
    );
  });

  it('refuses SEAT_REVOKED for the wrong kind, a refund that is not in full, and a payment that did not confirm the seat', async () => {
    // wrong kind: a capture that arrived with refunds
    const wrongKind = await h.checkout('d2kind@example.com');
    await h.capture(wrongKind, 'pay_d2kind', { amount_refunded: 100 });
    const ctr = await h.exceptionOf(
      wrongKind.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    assert.equal((await h.resolve(ctr.id, 'SEAT_REVOKED')).status, 400);

    // right kind, but the processed refunds are below the amount
    const partial = await h.checkout('d2partial@example.com');
    await h.capture(partial, 'pay_d2partial');
    await h.refundEvent(
      'refund.processed',
      'rfnd_d2partial',
      'pay_d2partial',
      1000,
      'processed',
    );
    await insertPaymentException(h.server.db, {
      paymentId: partial.paymentId,
      providerPaymentId: 'pay_d2partial',
      kind: PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed,
      details: {},
      createdAt: new Date().toISOString(),
    });
    const notFull = await h.exceptionOf(
      partial.paymentId,
      PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed,
    );
    const notFullResponse = await h.resolve(notFull.id, 'SEAT_REVOKED');
    assert.equal(notFullResponse.status, 400);
    assert.match(notFullResponse.body.message, /no longer refunded in full/);
    assert.equal(await h.seatStatus(partial.paymentId), 'CONFIRMED');

    // right kind, full refund, but another open exception says this payment
    // did not confirm the seat
    const blocked = await fullyRefundedSeat('d2blocked@example.com');
    await insertPaymentException(h.server.db, {
      paymentId: blocked.order.paymentId,
      providerPaymentId: blocked.pid,
      kind: PAYMENT_EXCEPTION_KIND.capturedForConfirmedSeat,
      details: {},
      createdAt: new Date().toISOString(),
    });
    const blockedResponse = await h.resolve(
      blocked.exception.id,
      'SEAT_REVOKED',
    );
    assert.equal(blockedResponse.status, 400);
    assert.match(blockedResponse.body.message, /did not confirm/);
    assert.equal(await h.seatStatus(blocked.order.paymentId), 'CONFIRMED');
  });

  it('opens a PARTIAL exception for a partial refund and a REFUNDED_AFTER one only for a full refund (D11)', async () => {
    const order = await h.checkout('d11@example.com');
    await h.capture(order, 'pay_d11');
    // pending refunds are not final: no exception
    await h.refundEvent(
      'refund.created',
      'rfnd_d11_a',
      'pay_d11',
      1000,
      'pending',
    );
    assert.deepEqual(await h.exceptions(order.paymentId), []);

    await h.refundEvent(
      'refund.processed',
      'rfnd_d11_a',
      'pay_d11',
      1000,
      'processed',
    );
    assert.deepEqual(
      (await h.exceptions(order.paymentId)).map(row => row.kind),
      ['PARTIAL_REFUND_AFTER_SEAT_CONFIRMED'],
    );
    // A repeat delivery changes nothing (one exception per payment and kind)
    await h.refundEvent(
      'refund.processed',
      'rfnd_d11_a',
      'pay_d11',
      1000,
      'processed',
      'evt_d11_again',
    );
    assert.equal((await h.exceptions(order.paymentId)).length, 1);
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');

    const partial = await h.exceptionOf(
      order.paymentId,
      'PARTIAL_REFUND_AFTER_SEAT_CONFIRMED',
    );
    for (const resolution of ['REFUNDED', 'SEAT_CONFIRMED', 'SEAT_REVOKED']) {
      const refused = await h.resolve(partial.id, resolution);
      assert.equal(refused.status, 400, resolution);
    }
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');
    const acknowledged = await h.resolve(
      partial.id,
      'NO_ACTION',
      'Seen; seat kept',
    );
    assert.equal(acknowledged.status, 200, JSON.stringify(acknowledged.body));
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');
    const [entry] = (await h.audit(partial.id)).filter(
      row => row.action === 'PAYMENT_EXCEPTION_RESOLVED',
    );
    assert.equal(entry.details.kind, 'PARTIAL_REFUND_AFTER_SEAT_CONFIRMED');
    assert.equal(entry.details.refunds.processedPaise, 1000);

    // The rest is refunded: now the full-refund exception opens as well
    await h.refundEvent(
      'refund.processed',
      'rfnd_d11_b',
      'pay_d11',
      order.amountPaise - 1000,
      'processed',
    );
    assert.deepEqual(
      (await h.exceptions(order.paymentId)).map(row => row.kind),
      ['PARTIAL_REFUND_AFTER_SEAT_CONFIRMED', 'REFUNDED_AFTER_SEAT_CONFIRMED'],
    );
  });

  it('a full refund opens only REFUNDED_AFTER_SEAT_CONFIRMED, never the partial kind', async () => {
    const { order } = await fullyRefundedSeat('d11full@example.com');
    assert.deepEqual(
      (await h.exceptions(order.paymentId)).map(row => row.kind),
      ['REFUNDED_AFTER_SEAT_CONFIRMED'],
    );
  });

  it('the finance job finds a missed partial refund and keeps the payment out of invoicing', async () => {
    const order = await h.checkout('d11job@example.com');
    await h.capture(order, 'pay_d11job');
    await insertRefund(h.server.db, {
      id: randomUUID(),
      paymentId: order.paymentId,
      provider: 'RAZORPAY',
      providerRefundId: 'rfnd_d11job',
      receipt: 'rcpt_d11job',
      requestKey: null,
      amountPaise: 700,
      currency: 'INR',
      status: 'PROCESSED',
      reason: null,
      source: 'PROVIDER_DASHBOARD',
      requestedBy: null,
      timestamp: new Date().toISOString(),
    });
    h.fake.paymentRefunds.set('pay_d11job', [
      h.providerRefund('rfnd_d11job', 'pay_d11job', 700, 'processed'),
    ]);
    const result = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      {
        rateLimitMs: 0,
        dailyBatchSize: 0,
        historicalBatchSize: 0,
      },
    );
    assert.ok(result.flagged >= 1);
    assert.deepEqual(
      (await h.exceptions(order.paymentId)).map(row => row.kind),
      ['PARTIAL_REFUND_AFTER_SEAT_CONFIRMED'],
    );
    const open = await h.server.db.get(
      `SELECT 1 FROM payment_exceptions WHERE payment_id = $1 AND status = 'OPEN'`,
      [order.paymentId],
    );
    assert.ok(open, 'an open exception keeps the payment from being invoiced');
  });
});

describe('a payment recorded FAILED that Razorpay captured (D3, N1)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  const failPayment = async (order: Order, pid = 'pay_failed_try') => {
    const response = await h.webhook({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: pid,
            order_id: order.orderId,
            amount: order.amountPaise,
            currency: 'INR',
            status: 'failed',
            error_code: 'BAD_REQUEST_ERROR',
          },
        },
      },
    });
    assert.equal(response.status, 200);
    assert.equal(await h.paymentStatus(order.paymentId), 'FAILED');
  };

  const providerCaptured = (
    order: Order,
    id: string,
    amountPaise?: number,
  ) => ({
    id,
    orderId: order.orderId,
    status: 'captured',
    captured: true,
    amountPaise: amountPaise ?? order.amountPaise,
    currency: 'INR',
    amountRefundedPaise: 0,
  });

  it('applies the capture Razorpay reports for the order, once, through the capture path', async () => {
    const order = await h.checkout('d3@example.com');
    await failPayment(order, 'pay_d3_try1');
    h.fake.orderPayments.set(order.orderId, [
      {
        id: 'pay_d3_try1',
        orderId: order.orderId,
        status: 'failed',
        amountPaise: order.amountPaise,
        currency: 'INR',
      },
      providerCaptured(order, 'pay_d3_try2'),
    ]);
    h.advance(2 * HOUR_MS);
    const first = await reconcileFailedPayments(h.context(), h.fake.gateway);
    assert.equal(first.captured, 1);
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');
    const second = await reconcileFailedPayments(h.context(), h.fake.gateway);
    assert.deepEqual(second, {
      checked: 0,
      captured: 0,
      ambiguous: 0,
      skipped: 0,
    });
  });

  it('asks about a failed payment at most once per spacing, only inside the window and not while the buyer may still be retrying', async () => {
    const order = await h.checkout('d3space@example.com');
    await failPayment(order, 'pay_d3space');
    h.fake.orderPayments.set(order.orderId, []);

    // too recent: the buyer may still be retrying
    h.advance(10 * 60 * 1000);
    assert.equal(
      (await reconcileFailedPayments(h.context(), h.fake.gateway)).checked,
      0,
    );

    h.advance(HOUR_MS);
    assert.equal(
      (await reconcileFailedPayments(h.context(), h.fake.gateway)).checked,
      1,
    );
    // checked just now: not again before the spacing has passed
    assert.equal(
      (await reconcileFailedPayments(h.context(), h.fake.gateway)).checked,
      0,
    );
    h.advance(FAILED_RECHECK_SPACING_MS + 1000);
    assert.equal(
      (await reconcileFailedPayments(h.context(), h.fake.gateway)).checked,
      1,
    );

    // beyond the window it is left alone
    h.advance(8 * 24 * HOUR_MS);
    assert.equal(
      (await reconcileFailedPayments(h.context(), h.fake.gateway)).checked,
      0,
    );
  });

  it('opens nothing and applies nothing when more than one payment on the order is captured', async () => {
    const order = await h.checkout('d3ambiguous@example.com');
    await failPayment(order, 'pay_d3amb_try');
    h.fake.orderPayments.set(order.orderId, [
      providerCaptured(order, 'pay_d3amb_a'),
      providerCaptured(order, 'pay_d3amb_b'),
    ]);
    h.advance(2 * HOUR_MS);
    const result = await reconcileFailedPayments(h.context(), h.fake.gateway);
    assert.equal(result.ambiguous, 1);
    assert.equal(result.captured, 0);
    assert.equal(await h.paymentStatus(order.paymentId), 'FAILED');
    const [entry] = await h.audit(order.paymentId);
    assert.equal(entry.action, 'DUPLICATE_CAPTURE_ON_ORDER');
    assert.deepEqual(entry.details.providerPaymentIds, [
      'pay_d3amb_a',
      'pay_d3amb_b',
    ]);
  });

  it('audits an ambiguous payment once however often it is rechecked, and still rechecks it', async () => {
    const order = await h.checkout('d3amb-once@example.com');
    await failPayment(order, 'pay_d3once_try');
    h.fake.orderPayments.set(order.orderId, [
      providerCaptured(order, 'pay_d3once_a'),
      providerCaptured(order, 'pay_d3once_b'),
    ]);
    for (let run = 0; run < 3; run += 1) {
      h.advance(FAILED_RECHECK_SPACING_MS + 1000);
      await reconcileFailedPayments(h.context(), h.fake.gateway);
    }
    // rechecked every time: three attempts, all ambiguous
    const attempt = await h.server.db.get<{
      attempts: number;
      last_error: string;
    }>(
      `SELECT attempts, last_error FROM payment_reconciliation_attempts
       WHERE payment_id = $1 AND task = 'FAILED_CAPTURE_CHECK'`,
      [order.paymentId],
    );
    assert.equal(Number(attempt?.attempts), 3);
    assert.equal(attempt?.last_error, 'AMBIGUOUS');
    const entries = (await h.audit(order.paymentId)).filter(
      row => row.action === 'DUPLICATE_CAPTURE_ON_ORDER',
    );
    assert.equal(entries.length, 1);

    // A different set of captures is news: audited again
    h.fake.orderPayments.set(order.orderId, [
      providerCaptured(order, 'pay_d3once_a'),
      providerCaptured(order, 'pay_d3once_c'),
    ]);
    h.advance(FAILED_RECHECK_SPACING_MS + 1000);
    await reconcileFailedPayments(h.context(), h.fake.gateway);
    assert.equal(
      (await h.audit(order.paymentId)).filter(
        row => row.action === 'DUPLICATE_CAPTURE_ON_ORDER',
      ).length,
      2,
    );
  });

  it('ignores a captured payment that belongs to a different order', async () => {
    const order = await h.checkout('d3other@example.com');
    await failPayment(order, 'pay_d3other_try');
    h.fake.orderPayments.set(order.orderId, [
      providerCaptured(order, 'pay_d3other_mine'),
      {
        ...providerCaptured(order, 'pay_d3other_foreign'),
        orderId: 'order_somebody_else',
      },
    ]);
    h.advance(2 * HOUR_MS);
    const result = await reconcileFailedPayments(h.context(), h.fake.gateway);
    assert.equal(result.ambiguous, 0);
    assert.equal(result.captured, 1);
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
  });

  it('spaces its Razorpay calls', async () => {
    for (let i = 0; i < 3; i += 1) {
      const order = await h.checkout(`d3space${i}b@example.com`);
      await failPayment(order, `pay_d3spaceb_${i}`);
      h.fake.orderPayments.set(order.orderId, []);
    }
    h.advance(2 * HOUR_MS);
    const started = Date.now();
    const result = await reconcileFailedPayments(h.context(), h.fake.gateway, {
      rateLimitMs: 60,
    });
    assert.equal(result.checked, 3);
    assert.ok(Date.now() - started >= 110, 'two gaps of 60 ms');
  });

  it('does not apply a captured payment whose amount differs from the order, and counts an unreadable answer as an attempt', async () => {
    const mismatch = await h.checkout('d3mismatch@example.com');
    await failPayment(mismatch, 'pay_d3mm_try');
    h.fake.orderPayments.set(mismatch.orderId, [
      providerCaptured(mismatch, 'pay_d3mm', mismatch.amountPaise - 100),
    ]);
    const unreadable = await h.checkout('d3unreadable@example.com');
    await failPayment(unreadable, 'pay_d3un_try');
    h.fake.orderPayments.set(unreadable.orderId, 'unreachable');
    h.advance(2 * HOUR_MS);
    const result = await reconcileFailedPayments(h.context(), h.fake.gateway);
    assert.equal(result.skipped, 1);
    assert.equal(await h.paymentStatus(mismatch.paymentId), 'FAILED');
    assert.equal(await h.paymentStatus(unreadable.paymentId), 'FAILED');
    const attempt = await h.server.db.get<{
      attempts: number;
      last_error: string;
    }>(
      `SELECT attempts, last_error FROM payment_reconciliation_attempts
       WHERE payment_id = $1 AND task = 'FAILED_CAPTURE_CHECK'`,
      [unreadable.paymentId],
    );
    assert.equal(Number(attempt?.attempts), 1);
    assert.equal(attempt?.last_error, 'UNREADABLE');
  });

  it('keeps the event, logs and audits a second captured payment on an order that is already paid (N1)', async () => {
    const order = await h.checkout('n1@example.com');
    await h.capture(order, 'pay_n1_a');
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
    // The same payment again, under a new event id: nothing to report
    await h.capture(order, 'pay_n1_a', {}, 'evt_n1_repeat');
    assert.deepEqual(await h.audit(order.paymentId), []);

    await h.capture(order, 'pay_n1_b', {}, 'evt_n1_second');
    const event = await h.server.db.get<{ outcome: string }>(
      `SELECT outcome FROM payment_events WHERE event_id = 'evt_n1_second'`,
    );
    assert.equal(event?.outcome, 'IGNORED_STALE');
    const [entry] = await h.audit(order.paymentId);
    assert.equal(entry.action, 'DUPLICATE_CAPTURE_ON_ORDER');
    assert.equal(entry.details.providerPaymentId, 'pay_n1_a');
    assert.equal(entry.details.duplicateProviderPaymentId, 'pay_n1_b');
    // the delivery of the same event again adds nothing
    await h.capture(order, 'pay_n1_b', {}, 'evt_n1_second');
    assert.equal((await h.audit(order.paymentId)).length, 1);
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
  });
});

describe('what checkout reveals (D8)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  const attempt = (email: string, kind: 'ENROLMENT' | 'PRE_REGISTRATION') =>
    h.server.createClient().request('POST', '/api/payments/checkout', {
      kind,
      ...(kind === 'ENROLMENT'
        ? { batchId: BATCH }
        : { topicId: PRE_REGISTER_TOPIC }),
      fullName: 'Someone Else',
      email,
      mobile: '+91 98765 43210',
      state: 'Rajasthan',
      city: 'Jaipur',
      customerType: 'INDIVIDUAL',
      addressLine1: '12 Civil Lines',
      pinCode: '302006',
    });

  it('answers the same neutral 409, with no details, whether the email has paid, is under review or has pre-registered', async () => {
    const paid = await h.checkout('d8paid@example.com');
    await h.capture(paid, 'pay_d8paid');
    const paidAgain = await attempt('d8paid@example.com', 'ENROLMENT');

    const preRegistered = await h.checkout(
      'd8pre@example.com',
      'PRE_REGISTRATION',
    );
    await h.capture(preRegistered, 'pay_d8pre');
    const preAgain = await attempt('d8pre@example.com', 'PRE_REGISTRATION');

    const review = await h.checkout('d8review@example.com');
    await h.capture(review, 'pay_d8review', { amount_refunded: 100 });
    const reviewAgain = await attempt('d8review@example.com', 'ENROLMENT');

    for (const response of [paidAgain, preAgain, reviewAgain]) {
      assert.equal(response.status, 409);
      assert.equal(response.body.code, 'CHECKOUT_UNAVAILABLE');
      assert.equal(response.body.details, null);
      assert.doesNotMatch(
        JSON.stringify(response.body),
        /enrol|already pre|review|has paid|[0-9a-f]{8}-[0-9a-f]{4}/i,
      );
    }
    assert.deepEqual(paidAgain.body, preAgain.body);
    assert.deepEqual(paidAgain.body, reviewAgain.body);
  });

  it('never resets a confirmed pre-registration, and refuses one whose payment is under review', async () => {
    const order = await h.checkout(
      'd7sequential@example.com',
      'PRE_REGISTRATION',
    );
    await h.capture(order, 'pay_d7seq');
    const second = await attempt(
      'd7sequential@example.com',
      'PRE_REGISTRATION',
    );
    assert.equal(second.status, 409);
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');

    const reviewed = await h.checkout(
      'd7review@example.com',
      'PRE_REGISTRATION',
    );
    await h.capture(reviewed, 'pay_d7review', { amount_refunded: 100 });
    assert.equal(await h.seatStatus(reviewed.paymentId), 'PENDING_PAYMENT');
    const again = await attempt('d7review@example.com', 'PRE_REGISTRATION');
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'CHECKOUT_UNAVAILABLE');
  });
});

describe('the browser confirmation never fails after the capture committed (D9)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  it('returns the committed status when the refund bookkeeping fails', async () => {
    const order = await h.checkout('d9@example.com');
    const pid = 'pay_d9';
    h.fake.payments.set(pid, {
      id: pid,
      orderId: order.orderId,
      status: 'refunded',
      captured: true,
      amountPaise: order.amountPaise,
      currency: 'INR',
      amountRefundedPaise: order.amountPaise,
    });
    h.fake.paymentRefunds.set(pid, [
      h.providerRefund('rfnd_d9', pid, order.amountPaise, 'processed'),
    ]);
    const realDb = h.server.db;
    const failing = new Proxy(realDb, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return (sql: string, params?: unknown[]) => {
            if (sql.includes('INSERT INTO payment_refund_syncs')) {
              throw new Error('simulated transient database error');
            }
            return target.query(sql, params);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const result = await verifyPayment(
      { ...h.context(), db: failing },
      h.fake.gateway,
      {
        paymentId: order.paymentId,
        providerOrderId: order.orderId,
        providerPaymentId: pid,
        signature: signFakePayment(order.orderId, pid),
      },
    );
    // The capture (a payment refunded in full: no seat) is committed and reported
    assert.equal(result.status, 'PAID');
    assert.equal(result.seatConfirmed, false);
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
    assert.ok(await h.exceptions(order.paymentId));
  });
});

describe('bounded retries and quarantine for refund sync (D10)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  const noSweeps = {
    rateLimitMs: 0,
    dailyBatchSize: 0,
    historicalBatchSize: 0,
  };

  it('50 always-rejected payments do not starve a new one, and are quarantined after five attempts and shown to staff', async () => {
    const stuck: Order[] = [];
    for (let i = 0; i < 50; i += 1) {
      const order = await h.checkout(`d10stuck${i}@example.com`);
      await h.capture(order, `pay_d10_stuck_${i}`, { amount_refunded: 100 });
      // A refund that belongs to another Razorpay payment: always rejected
      h.fake.paymentRefunds.set(`pay_d10_stuck_${i}`, [
        h.providerRefund(
          `rfnd_d10_stuck_${i}`,
          'pay_somebody_else',
          100,
          'processed',
        ),
      ]);
      stuck.push(order);
      h.advance(1000);
    }
    const fresh = await h.checkout('d10fresh@example.com');
    await h.capture(fresh, 'pay_d10_fresh', { amount_refunded: 100 });
    h.fake.paymentRefunds.set('pay_d10_fresh', []);

    // Run 1: the 50 oldest are tried; rejected is an attempt, never "reconciled"
    const first = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(first.reconciled, 0);
    assert.equal(first.skipped, 50);
    // Run 2, soon after: they are backing off, so the new one is handled
    h.advance(60 * 1000);
    const second = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(second.reconciled, 1);
    assert.equal(second.skipped, 0);

    // Attempts 2..5 (each after the backoff): then quarantined
    for (let attempt = 2; attempt <= 5; attempt += 1) {
      h.advance(7 * HOUR_MS);
      const run = await reconcileRefundedCaptures(
        h.context(),
        h.fake.gateway,
        noSweeps,
      );
      assert.equal(run.skipped, 50, `attempt ${attempt}`);
    }
    const quarantined = await h.server.db.get<{ n: string }>(
      `SELECT COUNT(*) AS n FROM payment_reconciliation_attempts
       WHERE status = 'QUARANTINED' AND task = 'REFUND_SYNC'`,
    );
    assert.equal(Number(quarantined?.n), 50);

    // No longer retried
    h.advance(7 * HOUR_MS);
    const after = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(after.skipped, 0);
    assert.equal(after.reconciled, 0);

    // Staff can see them (viewPayments) and the audit log says why
    const staff = await h.server.signInStaff(FINANCE);
    const list = await staff.request(
      'GET',
      '/api/finance/reconciliation-quarantine?limit=200',
      undefined,
      ORIGIN,
    );
    assert.equal(list.status, 200);
    assert.equal(list.body.quarantined.length, 50);
    assert.equal(list.body.quarantined[0].task, 'REFUND_SYNC');
    assert.equal(list.body.quarantined[0].lastError, 'REJECTED');
    assert.equal(list.body.quarantined[0].attempts, 5);
    assert.ok(
      (await h.audit(stuck[0].paymentId)).some(
        row => row.action === 'RECONCILIATION_QUARANTINED',
      ),
    );
  });

  it('one permanently failing payment does not stop a cursor tier', async () => {
    const paid: Order[] = [];
    for (let i = 0; i < 5; i += 1) {
      const order = await h.checkout(`d10cursor${i}@example.com`);
      await h.capture(order, `pay_d10_cursor_${i}`);
      h.fake.paymentRefunds.set(`pay_d10_cursor_${i}`, []);
      paid.push(order);
      h.advance(1000);
    }
    const bad = paid[2];
    h.fake.paymentRefunds.set('pay_d10_cursor_2', [
      h.providerRefund(
        'rfnd_d10_cursor_bad',
        'pay_somebody_else',
        100,
        'processed',
      ),
    ]);
    const options = {
      rateLimitMs: 0,
      forceDaily: true,
      historicalBatchSize: 0,
      dailyBatchSize: 500,
    };
    const checkedBefore = async () =>
      Number(
        (
          await h.server.db.get<{ n: string }>(
            `SELECT COUNT(*) AS n FROM payment_refund_syncs s
             JOIN payments p ON p.id = s.payment_id
             WHERE p.id = ANY($1::text[])`,
            [paid.map(order => order.paymentId)],
          )
        )?.n,
      );
    // Runs 1-4: the failing one blocks progress past it, and is counted
    for (let run = 1; run <= 4; run += 1) {
      h.advance(HOUR_MS);
      await reconcileRefundedCaptures(h.context(), h.fake.gateway, options);
    }
    const stuckAt = await checkedBefore();
    assert.equal(
      stuckAt,
      2,
      'only the payments before the failing one are synced; later ones wait',
    );
    // Run 5: quarantined, and the tier carries on past it
    h.advance(HOUR_MS);
    await reconcileRefundedCaptures(h.context(), h.fake.gateway, options);
    const quarantined = await h.server.db.get<{ status: string }>(
      `SELECT status FROM payment_reconciliation_attempts
       WHERE payment_id = $1 AND task = 'REFUND_SYNC'`,
      [bad.paymentId],
    );
    assert.equal(quarantined?.status, 'QUARANTINED');
    // every other payment of the five has now been synced
    assert.equal(await checkedBefore(), 4);
  });

  it('an unreachable Razorpay never quarantines a payment inside a day, however often it fails', async () => {
    const order = await h.checkout('d10outage@example.com');
    await h.capture(order, 'pay_d10_outage', { amount_refunded: 100 });
    h.fake.paymentRefunds.set('pay_d10_outage', 'unreachable');
    for (let i = 0; i < 7; i += 1) {
      assert.notEqual(
        await syncPaymentRefundsFromGateway(
          h.context(),
          h.fake.gateway,
          order.paymentId,
          'pay_d10_outage',
        ),
        'quarantined',
      );
      h.advance(2 * HOUR_MS);
    }
    h.advance(24 * HOUR_MS);
    assert.equal(
      await syncPaymentRefundsFromGateway(
        h.context(),
        h.fake.gateway,
        order.paymentId,
        'pay_d10_outage',
      ),
      'quarantined',
    );
    // A clean read lifts it again
    h.fake.paymentRefunds.set('pay_d10_outage', []);
    assert.equal(
      await syncPaymentRefundsFromGateway(
        h.context(),
        h.fake.gateway,
        order.paymentId,
        'pay_d10_outage',
      ),
      'synced',
    );
    const row = await h.server.db.get<{ status: string; attempts: number }>(
      `SELECT status, attempts FROM payment_reconciliation_attempts
       WHERE payment_id = $1 AND task = 'REFUND_SYNC'`,
      [order.paymentId],
    );
    assert.deepEqual(
      { status: row?.status, attempts: Number(row?.attempts) },
      { status: 'RETRYING', attempts: 0 },
    );
  });
});

describe('webhook money fields are stored and judged, never trusted (D12)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  const outcomeOf = async (eventId: string) =>
    (
      await h.server.db.get<{ outcome: string }>(
        'SELECT outcome FROM payment_events WHERE event_id = $1',
        [eventId],
      )
    )?.outcome;

  const entity = (
    order: Order,
    pid: string,
    extra: Record<string, unknown>,
  ) => ({
    id: pid,
    order_id: order.orderId,
    amount: order.amountPaise,
    currency: 'INR',
    status: 'captured',
    ...extra,
  });

  const sendCapture = (
    order: Order,
    pid: string,
    extra: Record<string, unknown>,
    eventId: string,
  ) =>
    h.webhook(
      {
        event: 'payment.captured',
        payload: { payment: { entity: entity(order, pid, extra) } },
      },
      eventId,
    );

  it('answers 200, stores the event and applies nothing when a money field is unusable', async () => {
    const order = await h.checkout('d12@example.com');
    const bad: Array<[string, Record<string, unknown>]> = [
      ['fractional refunded', { amount_refunded: 100.5 }],
      ['string refunded', { amount_refunded: '0' }],
      ['negative refunded', { amount_refunded: -1 }],
      ['fractional amount', { amount: 100.5 }],
      ['negative amount', { amount: -100 }],
      ['string amount', { amount: String(order.amountPaise) }],
      ['unsafe amount', { amount: 1e20 }],
      ['missing amount', { amount: undefined }],
      ['missing payment id', { id: undefined }],
    ];
    for (const [name, extra] of bad) {
      const eventId = `evt_d12_${name.replace(/ /g, '_')}`;
      const response = await sendCapture(order, 'pay_d12', extra, eventId);
      assert.equal(response.status, 200, name);
      assert.equal(await outcomeOf(eventId), 'REJECTED_MISMATCH', name);
      assert.equal(await h.paymentStatus(order.paymentId), 'CREATED', name);
      assert.deepEqual(await h.exceptions(order.paymentId), [], name);
    }
    // A well-formed event for the same payment still works afterwards
    const good = await sendCapture(
      order,
      'pay_d12',
      { amount_refunded: 0 },
      'evt_d12_good',
    );
    assert.equal(good.status, 200);
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
    assert.equal(await h.seatStatus(order.paymentId), 'CONFIRMED');
  });

  it('treats an absent or null amount_refunded as unknown, as before', async () => {
    const order = await h.checkout('d12null@example.com');
    const response = await sendCapture(
      order,
      'pay_d12null',
      { amount_refunded: null },
      'evt_d12_null',
    );
    assert.equal(response.status, 200);
    assert.equal(await h.paymentStatus(order.paymentId), 'PAID');
  });

  it('applies a refund event whose payment entity lacks an amount or has an odd amount_refunded', async () => {
    const order = await h.checkout('d12refund@example.com');
    await h.capture(order, 'pay_d12refund');
    const response = await h.webhook(
      {
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_d12',
              payment_id: 'pay_d12refund',
              amount: 1000,
              currency: 'INR',
              status: 'processed',
              receipt: 'rcpt_d12',
            },
          },
          payment: { entity: { id: 'pay_d12refund', amount_refunded: 100.5 } },
        },
      },
      'evt_d12_refund',
    );
    assert.equal(response.status, 200);
    assert.equal(await outcomeOf('evt_d12_refund'), 'APPLIED');
    assert.deepEqual(
      await h.server.db.all(
        'SELECT status, amount_paise FROM payment_refunds WHERE provider_refund_id = $1',
        ['rfnd_d12'],
      ),
      [{ status: 'PROCESSED', amount_paise: 1000 }],
    );
  });

  it('ignores an odd amount_refunded on an event that is not a capture', async () => {
    const order = await h.checkout('d12failed@example.com');
    const response = await h.webhook(
      {
        event: 'payment.failed',
        payload: {
          payment: {
            entity: entity(order, 'pay_d12failed', {
              status: 'failed',
              amount_refunded: 'oops',
            }),
          },
        },
      },
      'evt_d12_failed',
    );
    assert.equal(response.status, 200);
    assert.equal(await h.paymentStatus(order.paymentId), 'FAILED');
  });

  it('stores a dispute event with an unusable amount without recording a dispute', async () => {
    const order = await h.checkout('d12dispute@example.com');
    await h.capture(order, 'pay_d12dispute');
    const response = await h.webhook(
      {
        event: 'payment.dispute.created',
        payload: {
          dispute: {
            entity: {
              id: 'disp_d12',
              payment_id: 'pay_d12dispute',
              amount: '10.5',
              status: 'open',
            },
          },
        },
      },
      'evt_d12_dispute',
    );
    assert.equal(response.status, 200);
    assert.equal(await outcomeOf('evt_d12_dispute'), 'RECORDED');
    assert.equal(
      Number(
        (
          await h.server.db.get<{ n: string }>(
            `SELECT COUNT(*) AS n FROM payment_disputes WHERE provider_dispute_id = 'disp_d12'`,
          )
        )?.n,
      ),
      0,
    );
  });
});

describe('leaving quarantine (refund sync)', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  before(async () => {
    h = await startHarness();
  });
  after(() => h.close());

  const noSweeps = {
    rateLimitMs: 0,
    dailyBatchSize: 0,
    historicalBatchSize: 0,
  };
  const WEEK_MS = 7 * 24 * HOUR_MS;
  const foreign = (id: string) => [
    h.providerRefund(`rfnd_${id}`, 'pay_somebody_else', 100, 'processed'),
  ];

  // A payment the sweeps quarantined: its refund list is always rejected
  const quarantineByRejection = async (id: string, capture = {}) => {
    const order = await h.checkout(`${id}@example.com`);
    await h.capture(order, `pay_${id}`, capture);
    h.fake.paymentRefunds.set(`pay_${id}`, foreign(id));
    for (let i = 0; i < 5; i += 1) {
      await syncPaymentRefundsFromGateway(
        h.context(),
        h.fake.gateway,
        order.paymentId,
        `pay_${id}`,
      );
    }
    assert.equal(await attemptStatus(order.paymentId), 'QUARANTINED');
    return order;
  };

  // Each test starts without quarantined payments left by the others
  beforeEach(async () => {
    await h.server.db.query('DELETE FROM payment_reconciliation_attempts');
  });

  const attempt = (paymentId: string) =>
    h.server.db.get<{
      status: string;
      attempts: number;
      last_attempt_at: string | Date;
    }>(
      `SELECT status, attempts, last_attempt_at FROM payment_reconciliation_attempts
       WHERE payment_id = $1 AND task = 'REFUND_SYNC'`,
      [paymentId],
    );
  const attemptStatus = async (paymentId: string) =>
    (await attempt(paymentId))?.status;
  const quarantineAudits = async (paymentId: string) =>
    (await h.audit(paymentId)).filter(
      row => row.action === 'RECONCILIATION_QUARANTINED',
    ).length;

  it('no sweep tier or urgent list offers a quarantined payment', async () => {
    const plain = await h.checkout('qlist-plain@example.com');
    await h.capture(plain, 'pay_qlist_plain');
    const refunded = await h.checkout('qlist-refunded@example.com');
    await h.capture(refunded, 'pay_qlist_refunded', { amount_refunded: 100 });

    const ids = async () => ({
      daily: (
        await listRecentPaidPaymentsForRefundCheck(h.server.db, {
          sinceIso: '2020-01-01T00:00:00.000Z',
          cursorPaidAt: null,
          cursorPaymentId: null,
          limit: 500,
        })
      ).map(row => row.id),
      historical: (
        await listOlderConfirmedPaymentsForRefundCheck(h.server.db, {
          beforeIso: '2100-01-01T00:00:00.000Z',
          cursorPaidAt: null,
          cursorPaymentId: null,
          limit: 500,
        })
      ).map(row => row.id),
      urgent: (
        await listPaymentsAwaitingProviderRefunds(
          h.server.db,
          500,
          h.context().now(),
        )
      ).map(row => row.id),
    });
    const before = await ids();
    assert.ok(before.daily.includes(plain.paymentId));
    assert.ok(before.historical.includes(plain.paymentId));
    assert.ok(before.urgent.includes(refunded.paymentId));

    for (const order of [plain, refunded]) {
      await h.server.db.query(
        `INSERT INTO payment_reconciliation_attempts
           (payment_id, task, status, attempts, first_failed_at,
            last_attempt_at, last_error, quarantined_at)
         VALUES ($1, 'REFUND_SYNC', 'QUARANTINED', 5, $2, $2, 'REJECTED', $2)`,
        [order.paymentId, h.context().now().toISOString()],
      );
    }
    const after = await ids();
    assert.ok(!after.daily.includes(plain.paymentId), 'daily tier');
    assert.ok(!after.historical.includes(plain.paymentId), 'historical tier');
    assert.ok(!after.urgent.includes(refunded.paymentId), 'urgent tier');
  });

  it('the hourly job re-offers a quarantined payment at most once a week; a clean read lifts it, a failure keeps it without a second audit row', async () => {
    const fixable = await quarantineByRejection('qauto-fixable');
    const broken = await quarantineByRejection('qauto-broken');
    assert.equal(await quarantineAudits(broken.paymentId), 1);

    h.advance(WEEK_MS - HOUR_MS);
    const early = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(early.quarantineRetried, 0);

    h.advance(2 * HOUR_MS);
    h.fake.paymentRefunds.set('pay_qauto-fixable', []);
    const brokenBefore = await attempt(broken.paymentId);
    const run = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(run.quarantineRetried, 2);
    assert.equal(await attemptStatus(fixable.paymentId), 'RETRYING');
    const brokenAfter = await attempt(broken.paymentId);
    assert.equal(brokenAfter?.status, 'QUARANTINED');
    assert.equal(
      Number(brokenAfter?.attempts),
      Number(brokenBefore?.attempts) + 1,
    );
    assert.ok(
      new Date(String(brokenAfter?.last_attempt_at)).getTime() >
        new Date(String(brokenBefore?.last_attempt_at)).getTime(),
    );
    assert.equal(await quarantineAudits(broken.paymentId), 1);

    // not again for another week
    h.advance(HOUR_MS);
    const again = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(again.quarantineRetried, 0);
    h.advance(WEEK_MS);
    const later = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(later.quarantineRetried, 1);
    assert.equal(await quarantineAudits(broken.paymentId), 1);
  });

  it('re-offers at most 20 quarantined payments per run', async () => {
    const orders: Order[] = [];
    for (let i = 0; i < 25; i += 1) {
      const order = await h.checkout(`qbound${i}@example.com`);
      await h.capture(order, `pay_qbound_${i}`);
      h.fake.paymentRefunds.set(`pay_qbound_${i}`, []);
      await h.server.db.query(
        `INSERT INTO payment_reconciliation_attempts
           (payment_id, task, status, attempts, first_failed_at,
            last_attempt_at, last_error, quarantined_at)
         VALUES ($1, 'REFUND_SYNC', 'QUARANTINED', 5, $2, $2, 'REJECTED', $2)`,
        [order.paymentId, h.context().now().toISOString()],
      );
      orders.push(order);
    }
    h.advance(WEEK_MS + HOUR_MS);
    const run = await reconcileRefundedCaptures(
      h.context(),
      h.fake.gateway,
      noSweeps,
    );
    assert.equal(run.quarantineRetried, 20);
    const left = await h.server.db.get<{ n: string }>(
      `SELECT COUNT(*) AS n FROM payment_reconciliation_attempts
       WHERE status = 'QUARANTINED' AND payment_id = ANY($1::text[])`,
      [orders.map(order => order.paymentId)],
    );
    assert.equal(Number(left?.n), 5);
  });

  it('staff retry a quarantined refund sync now: audited, strict, only for quarantined payments, and it unblocks SEAT_CONFIRMED', async () => {
    const order = await quarantineByRejection('qstaff', {
      amount_refunded: 1500,
    });
    const exception = await h.exceptionOf(
      order.paymentId,
      'CAPTURED_THEN_REFUNDED',
    );
    const staff = await h.server.signInStaff(FINANCE);
    const url = `/api/finance/reconciliation-quarantine/${order.paymentId}/retry`;

    // Without a clean sync the seat cannot be confirmed
    assert.equal((await h.resolve(exception.id, 'SEAT_CONFIRMED')).status, 400);

    const strict = await staff.request(
      'POST',
      url,
      { note: 'checking', other: 1 },
      ORIGIN,
    );
    assert.equal(strict.status, 400);
    assert.equal(strict.body.code, ERROR_CODE.requestValidationFailed);

    // Still broken at Razorpay: one attempt, still quarantined
    h.advance(1000);
    const still = await staff.request('POST', url, {}, ORIGIN);
    assert.equal(still.status, 200, JSON.stringify(still.body));
    assert.equal(still.body.paymentId, order.paymentId);
    assert.equal(still.body.outcome, 'quarantined');
    assert.equal(still.body.quarantined, true);

    // Razorpay's list is now readable
    h.fake.paymentRefunds.set('pay_qstaff', [
      h.providerRefund('rfnd_qstaff_ok', 'pay_qstaff', 1500, 'failed'),
    ]);
    h.advance(1000);
    const lifted = await staff.request(
      'POST',
      url,
      { note: 'Razorpay fixed' },
      ORIGIN,
    );
    assert.equal(lifted.status, 200, JSON.stringify(lifted.body));
    assert.equal(lifted.body.outcome, 'synced');
    assert.equal(lifted.body.quarantined, false);
    assert.equal(await attemptStatus(order.paymentId), 'RETRYING');

    const retried = (await h.audit(order.paymentId)).filter(
      row => row.action === 'RECONCILIATION_RETRY_REQUESTED',
    );
    assert.equal(retried.length, 2);
    assert.equal(retried[1].details.note, 'Razorpay fixed');
    assert.equal(retried[1].details.outcome, 'synced');

    // No longer quarantined: nothing to retry
    const gone = await staff.request('POST', url, {}, ORIGIN);
    assert.equal(gone.status, 404);
    const unknown = await staff.request(
      'POST',
      '/api/finance/reconciliation-quarantine/pay_nope/retry',
      {},
      ORIGIN,
    );
    assert.equal(unknown.status, 404);

    const resolved = await h.resolve(exception.id, 'SEAT_CONFIRMED');
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  });

  it('only staff who manage refunds can retry', async () => {
    const order = await quarantineByRejection('qperm');
    const student = h.server.createClient();
    const anonymous = await student.request(
      'POST',
      `/api/finance/reconciliation-quarantine/${order.paymentId}/retry`,
      {},
      ORIGIN,
    );
    assert.ok([401, 403].includes(anonymous.status));
    assert.equal(await attemptStatus(order.paymentId), 'QUARANTINED');
  });
});
