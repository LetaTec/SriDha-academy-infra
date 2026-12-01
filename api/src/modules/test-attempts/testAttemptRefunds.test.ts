import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import { createScriptedRazorpay } from '../../test/fakeRazorpay.js';
import { startTestServer, type TestClient } from '../../test/testServer.js';

const WEBHOOK_SECRET = 'whsec_test';
const FINANCE_EMAIL = 'finance@sridha.test';
// A topic that has a paid test
const TEST_TOPIC = 'topic_physics_ray_optics_class_12';

const BILLING = {
  fullName: 'Meera Iyer',
  email: 'meera.refund@example.com',
  mobile: '+91 98765 43210',
  state: 'Karnataka',
  city: 'Bengaluru',
  customerType: 'INDIVIDUAL',
  pinCode: '560001',
};

const signWebhook = (body: unknown) =>
  createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex');

// A refund on a paid topic test (owner decision, PR #52): once Razorpay has
// PROCESSED a refund the student's access ends; a pending or failed refund
// never ends it
describe('refunds of a paid topic test', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  let razorpay: ReturnType<typeof createScriptedRazorpay>;
  let finance: TestClient;
  let eventNumber = 0;
  let buyer = 0;

  before(async () => {
    razorpay = createScriptedRazorpay();
    server = await startTestServer({
      paymentGateway: razorpay.gateway,
      razorpayWebhookSecret: WEBHOOK_SECRET,
      financeAdminEmails: [FINANCE_EMAIL],
    });
    finance = await server.signInStaff(FINANCE_EMAIL);
  });

  after(async () => {
    await server.close();
  });

  beforeEach(() => {
    razorpay.refundRequests.length = 0;
    razorpay.state.refundResult = request => ({
      outcome: 'created',
      refund: {
        id: `rfnd_${razorpay.refundRequests.length}_${request.receipt}`,
        status: 'pending',
        amountPaise: request.amountPaise,
        currency: 'INR',
        paymentId: request.providerPaymentId,
        receipt: request.receipt,
      },
    });
  });

  const deliver = (body: Record<string, unknown>) => {
    eventNumber += 1;
    return server
      .createClient()
      .request('POST', '/api/payments/webhook', body, {
        'X-Razorpay-Signature': signWebhook(body),
        'X-Razorpay-Event-Id': `evt_test_refunds_${eventNumber}`,
      });
  };

  // A signed-in student buys an attempt and Razorpay reports it captured
  const paidAttempt = async () => {
    buyer += 1;
    const email = `meera.refund${buyer}@example.com`;
    const { client } = await server.signUpStudent({
      fullName: 'Meera Iyer',
      email,
      password: 'correct-horse-1',
    });
    const checkout = await client.request('POST', '/api/payments/checkout', {
      kind: 'TEST_ATTEMPT',
      topicId: TEST_TOPIC,
      ...BILLING,
      email,
    });
    assert.equal(checkout.status, 201);
    const { paymentId, provider, amount } = checkout.body.checkout;
    const providerPaymentId = `pay_test_refund_${buyer}`;
    const captured = await deliver({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: providerPaymentId,
            order_id: provider.orderId,
            amount: amount.amountPaise,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    assert.equal(captured.status, 200);
    return {
      client,
      paymentId: String(paymentId),
      providerPaymentId,
      amountPaise: Number(amount.amountPaise),
    };
  };

  const attemptStatus = async (paymentId: string) =>
    (
      await server.db.get<{ status: string }>(
        `SELECT a.status FROM test_attempts a
         JOIN payments p ON p.test_attempt_id = a.id WHERE p.id = $1`,
        [paymentId],
      )
    )?.status;

  const attemptsOf = async (client: TestClient) =>
    (await client.request('GET', '/api/test-attempts')).body.attempts;

  const refundEvent = (
    event: 'refund.created' | 'refund.processed' | 'refund.failed',
    refundId: string,
    providerPaymentId: string,
    amountPaise: number,
    receipt: string,
  ) => ({
    event,
    payload: {
      refund: {
        entity: {
          id: refundId,
          payment_id: providerPaymentId,
          amount: amountPaise,
          currency: 'INR',
          status: {
            'refund.created': 'pending',
            'refund.processed': 'processed',
            'refund.failed': 'failed',
          }[event],
          receipt,
        },
      },
    },
  });

  it('confirms the attempt when the payment is captured, and lists it', async () => {
    const paid = await paidAttempt();
    assert.equal(await attemptStatus(paid.paymentId), 'CONFIRMED');
    assert.equal((await attemptsOf(paid.client)).length, 1);
  });

  it('keeps access while the refund is pending, and after it fails', async () => {
    const paid = await paidAttempt();
    const requested = await finance.request(
      'POST',
      `/api/finance/payments/${paid.paymentId}/refunds`,
      { reason: 'Asked to cancel' },
    );
    assert.equal(requested.status, 201);
    assert.equal(requested.body.refund.status, 'PENDING');
    assert.equal(await attemptStatus(paid.paymentId), 'CONFIRMED');
    assert.equal((await attemptsOf(paid.client)).length, 1);

    const [sent] = razorpay.refundRequests;
    await deliver(
      refundEvent(
        'refund.failed',
        requested.body.refund.providerRefundId,
        paid.providerPaymentId,
        paid.amountPaise,
        sent!.receipt,
      ),
    );
    assert.equal(await attemptStatus(paid.paymentId), 'CONFIRMED');
    assert.equal((await attemptsOf(paid.client)).length, 1);
    const revoked = await server.db.get(
      `SELECT 1 FROM finance_audit_log WHERE action = 'TEST_ACCESS_REVOKED' AND details->>'paymentId' = $1`,
      [paid.paymentId],
    );
    assert.equal(revoked ?? null, null);
  });

  it('ends access when Razorpay reports the refund processed, and says so in the audit log', async () => {
    const paid = await paidAttempt();
    const requested = await finance.request(
      'POST',
      `/api/finance/payments/${paid.paymentId}/refunds`,
      { reason: 'Asked to cancel' },
    );
    assert.equal(requested.status, 201);
    const [sent] = razorpay.refundRequests;

    await deliver(
      refundEvent(
        'refund.processed',
        requested.body.refund.providerRefundId,
        paid.providerPaymentId,
        paid.amountPaise,
        sent!.receipt,
      ),
    );

    assert.equal(await attemptStatus(paid.paymentId), 'CANCELLED');
    assert.deepEqual(await attemptsOf(paid.client), []);
    const audit = await server.db.all<{ actor_user_id: string | null }>(
      `SELECT actor_user_id FROM finance_audit_log
       WHERE action = 'TEST_ACCESS_REVOKED' AND details->>'paymentId' = $1`,
      [paid.paymentId],
    );
    assert.equal(audit.length, 1);
    // The system acted, not a person, and no staff exception was needed
    assert.equal(audit[0]!.actor_user_id, null);
    const exceptions = await server.db.all(
      `SELECT id FROM payment_exceptions WHERE payment_id = $1`,
      [paid.paymentId],
    );
    assert.equal(exceptions.length, 0);

    // The same event again changes nothing
    await deliver(
      refundEvent(
        'refund.processed',
        requested.body.refund.providerRefundId,
        paid.providerPaymentId,
        paid.amountPaise,
        sent!.receipt,
      ),
    );
    assert.equal(await attemptStatus(paid.paymentId), 'CANCELLED');
  });

  it('ends access at once when the refund is already processed as it is requested', async () => {
    const paid = await paidAttempt();
    razorpay.state.refundResult = request => ({
      outcome: 'created',
      refund: {
        id: `rfnd_instant_${paid.paymentId}`,
        status: 'processed',
        amountPaise: request.amountPaise,
        currency: 'INR',
        paymentId: request.providerPaymentId,
        receipt: request.receipt,
      },
    });
    const requested = await finance.request(
      'POST',
      `/api/finance/payments/${paid.paymentId}/refunds`,
      { reason: 'Asked to cancel' },
    );
    assert.equal(requested.status, 201);
    assert.equal(await attemptStatus(paid.paymentId), 'CANCELLED');
    assert.deepEqual(await attemptsOf(paid.client), []);
  });

  it('tells the student their paid test is ready, not that they pre-registered', async () => {
    const paid = await paidAttempt();
    await server.runOutbox();
    const sent = server.sentPaymentConfirmations.filter(
      confirmation => confirmation.paymentReference === paid.providerPaymentId,
    );
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.isTest, true);
    assert.equal(sent[0]!.batch, null);
  });
});
