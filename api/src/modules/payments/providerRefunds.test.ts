import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';

import { loadConfig } from '../../config/env.js';
import { seedCatalogue } from '../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  transaction,
  type Database,
} from '../../db/client.js';
import { ApiError } from '../../http/errors.js';
import { startFinanceJobs } from '../../jobs/finance.js';
import {
  createScriptedRazorpay,
  signFakePayment,
} from '../../test/fakeRazorpay.js';
import {
  captureQuotedPayment,
  createQuotedPayment,
  recordTestApproval,
  TEST_LATER,
  TEST_PAID_AT,
} from '../../test/invoicing.js';
import {
  startTestServer,
  TEST_WEB_ORIGIN,
  testStudent,
} from '../../test/testServer.js';
import { insertEnrolment } from '../enrolments/enrolments.repository.js';
import { listPaymentIdsAwaitingInvoice } from '../finance/invoices/invoices.repository.js';
import {
  INVOICE_INELIGIBLE,
  InvoiceIneligibleError,
  issueInvoice,
  reconcileMissingInvoices,
} from '../finance/invoices/invoices.service.js';
import { getInvoicingActivation } from '../finance/invoices/invoicing.activation.js';
import {
  listPaymentExceptions,
  resolvePaymentException,
} from '../finance/paymentExceptions.service.js';
import {
  createTaxQuote,
  redeemTaxQuote,
} from '../finance/quotes/quotes.service.js';
import { resolveRefundException } from '../finance/refundsDesk.service.js';
import { applyPaymentEvent, EVENT_SOURCE } from './payments.lifecycle.js';
import {
  reconcileRefundedCaptures,
  recordProviderRefunds,
  syncPaymentRefundsFromGateway,
} from './payments.providerRefunds.js';
import { requestRefund } from './payments.refunds.js';
import { reconcilePendingRefunds } from './payments.refunds.reconciliation.js';
import {
  findPaymentRefundSync,
  findSeatOfPayment,
  getFinanceJobCursor,
  insertBuyerIfNew,
  insertPayment,
  listFullyRefundedConfirmedSeats,
  listOlderConfirmedPaymentsForRefundCheck,
  listPaymentsAwaitingProviderRefunds,
  markRefundRequiresReview,
  PAYMENT_EXCEPTION_KIND,
} from './payments.repository.js';
import { verifyPayment } from './payments.service.js';

const WEBHOOK_SECRET = 'whsec_provider_refunds_test';
const ORIGIN = { Origin: TEST_WEB_ORIGIN };
const BATCH_ID = 'batch_accountancy_rectification_of_errors_class_11_b2';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const signWebhook = (body: string) =>
  createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');

const postWebhook = async (
  baseUrl: string,
  payload: Record<string, unknown>,
) => {
  const body = JSON.stringify(payload);
  return fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(body),
    },
    body,
  });
};

const setupMemoryDb = async (clock: () => Date) => {
  const db = await openDatabase(':memory:');
  await runMigrations(db);
  await seedCatalogue(db);
  const staffId = randomUUID();
  await db.query(
    `INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
     VALUES ($1, $2, NULL, 'FINANCE_ADMIN', $3, $3)`,
    [staffId, `finance.${staffId}@sridha.test`, clock().toISOString()],
  );
  return {
    db,
    actor: { userId: staffId, role: 'FINANCE_ADMIN' as const },
  };
};

const createQuotedEnrolmentPayment = async (db: Database, at: Date) => {
  const timestamp = at.toISOString();
  const email = `enrol.buyer.${randomUUID()}@example.com`;
  const quote = await createTaxQuote(
    { db, now: () => at },
    {
      itemType: 'BATCH',
      itemId: BATCH_ID,
      customerType: 'INDIVIDUAL',
      customerEmail: email,
      addressLine1: '42 Worli Seaface',
      city: 'Mumbai',
      state: 'Maharashtra',
      pinCode: '400030',
    },
  );
  const userId = randomUUID();
  const enrolmentId = randomUUID();
  const paymentId = randomUUID();
  const orderId = `order_${randomUUID()}`;
  await insertBuyerIfNew(db, {
    id: userId,
    email,
    role: 'STUDENT',
    timestamp,
  });
  await insertEnrolment(db, {
    id: enrolmentId,
    userId,
    batchId: BATCH_ID,
    status: 'PENDING_PAYMENT',
    timestamp,
  });
  await insertPayment(db, {
    id: paymentId,
    userId,
    enrolmentId,
    preRegistrationId: null,
    testAttemptId: null,
    amountPaise: quote.totalAmountPaise,
    currency: 'INR',
    provider: 'RAZORPAY',
    providerOrderId: orderId,
    status: 'CREATED',
    billingName: 'Invoice Test Enrollee',
    billingEmail: email,
    billingMobile: '+91 98765 12345',
    billingState: 'Maharashtra',
    billingCity: 'Mumbai',
    customerType: 'INDIVIDUAL',
    addressLine1: '42 Worli Seaface',
    addressLine2: null,
    pinCode: '400030',
    billingStateCode: '27',
    businessLegalName: null,
    gstin: null,
    gstinStateCode: null,
    gstinCheck: null,
    purchaseOrderReference: null,
    itemDescription: 'Rectification of Errors Batch',
    itemTopicId: 'topic_accounts_rectification_of_errors_class_11',
    itemBatchId: BATCH_ID,
    unitPricePaise: quote.taxableAmountPaise,
    timestamp,
  });
  await transaction(db, async tx => {
    await redeemTaxQuote(tx, {
      quoteId: quote.id,
      userId: null,
      customerEmail: email,
      itemType: 'BATCH',
      itemId: BATCH_ID,
      cataloguePricePaise: quote.taxableAmountPaise,
      customerType: 'INDIVIDUAL',
      billingStateCode: '27',
      pinCode: '400030',
      gstin: null,
      now: at,
    });
    await tx.query(
      `UPDATE payments SET tax_status = 'QUOTED', tax_quote_id = $2 WHERE id = $1`,
      [paymentId, quote.id],
    );
  });
  return {
    paymentId,
    enrolmentId,
    orderId,
    amountPaise: quote.totalAmountPaise,
  };
};

describe('Provider refund sync, two-tier discovery, confirmed-seat flagging, and invoice exclusion', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const close of cleanups.splice(0).reverse()) {
      await close();
    }
  });

  const checkoutConfirmedOrExpired = async (
    server: Awaited<ReturnType<typeof startTestServer>>,
    studentEmail: string,
  ) => {
    const { client } = await server.signUpStudent(
      testStudent({ email: studentEmail }),
    );
    const created = await client.request(
      'POST',
      '/api/payments/checkout',
      {
        kind: 'ENROLMENT',
        batchId: BATCH_ID,
        fullName: 'Asha Verma',
        email: studentEmail,
        mobile: '+91 98765 43210',
        state: 'Rajasthan',
        city: 'Jaipur',
        customerType: 'INDIVIDUAL',
        addressLine1: '12 Civil Lines',
        pinCode: '302006',
      },
      ORIGIN,
    );
    assert.equal(created.status, 201);
    const checkout = created.body.checkout;
    return {
      client,
      paymentId: String(checkout.paymentId),
      orderId: String(checkout.provider.orderId),
      amountPaise: Number(checkout.amount.amountPaise),
    };
  };

  it('never invents paymentId, rejects malformed refunds, records sync status cleanly, and stays idempotent', async () => {
    const razorpay = createScriptedRazorpay();
    const now = new Date(TEST_PAID_AT.getTime() + 120_000);
    const { db } = await setupMemoryDb(() => now);
    cleanups.push(() => db.close());

    const payment = await createQuotedPayment(db, { at: TEST_PAID_AT });
    const captured = await captureQuotedPayment(db, payment, TEST_PAID_AT);
    const payRow = await db.get<{ provider_payment_id: string }>(
      'SELECT provider_payment_id FROM payments WHERE id = $1',
      [payment.paymentId],
    );
    const providerPaymentId = String(payRow?.provider_payment_id);
    assert.equal(captured.outcome, 'APPLIED');

    // Malformed payloads: missing paymentId and invalid blank refund id -> must NOT fabricate paymentId
    const badRefunds = [
      {
        id: 'rfnd_missing_pay_id',
        paymentId: null,
        amountPaise: payment.amountPaise,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_no_payid',
      },
      {
        id: '   ',
        paymentId: providerPaymentId,
        amountPaise: 500,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_blank_id',
      },
    ];
    razorpay.paymentRefunds.set(providerPaymentId, badRefunds);

    const firstOutcome = await syncPaymentRefundsFromGateway(
      { db, now: () => now },
      razorpay.gateway,
      payment.paymentId,
      providerPaymentId,
    );
    assert.equal(firstOutcome, 'rejected');
    // Partial/rejected payload must NOT be marked cleanly synced
    assert.equal(await findPaymentRefundSync(db, payment.paymentId), null);

    // Repeating malformed fetch still flags both cached REJECTED_MISMATCH events (never clears rejected count)
    // and stores zero duplicate rows
    const repeatMalformed = await recordProviderRefunds(
      { db, now: () => now },
      providerPaymentId,
      badRefunds,
    );
    assert.equal(repeatMalformed.recorded, 0);
    assert.equal(repeatMalformed.rejected, 2);

    const eventsAfterRepeat = await db.all<{
      outcome: string;
      event_id: string;
    }>(
      `SELECT outcome, event_id FROM payment_events
       WHERE provider_payment_id = $1 AND source = 'API_FETCH'`,
      [providerPaymentId],
    );
    assert.equal(eventsAfterRepeat.length, 2);
    assert.ok(eventsAfterRepeat.every(e => e.outcome === 'REJECTED_MISMATCH'));
    assert.ok(
      eventsAfterRepeat.some(e =>
        e.event_id.startsWith('refund-fetch-invalid:'),
      ),
    );

    // Fix gateway to simulate transient failure (returns null) -> fails cleanly without marking synced
    razorpay.gateway.fetchPaymentRefunds = async () => null;
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        razorpay.gateway,
        payment.paymentId,
        providerPaymentId,
      ),
      'failed',
    );
    assert.equal(await findPaymentRefundSync(db, payment.paymentId), null);

    // Restore gateway with valid FULL processed refund -> marks synced and flags confirmed seat
    const cleanGateway = createScriptedRazorpay();
    cleanGateway.paymentRefunds.set(providerPaymentId, [
      {
        id: 'rfnd_clean_full_1',
        paymentId: providerPaymentId,
        amountPaise: payment.amountPaise,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_clean_full_1',
      },
    ]);

    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        cleanGateway.gateway,
        payment.paymentId,
        providerPaymentId,
      ),
      'synced',
    );
    const syncRow = await findPaymentRefundSync(db, payment.paymentId);
    assert.equal(syncRow?.refundsFound, 1);

    // Seat remains CONFIRMED (never auto-revoked) and REFUNDED_AFTER_SEAT_CONFIRMED is opened
    const seat = await findSeatOfPayment(db, payment.paymentId);
    assert.equal(seat?.status, 'CONFIRMED');
    const exceptions = await listPaymentExceptions(db, {
      status: 'OPEN',
      limit: 20,
      offset: 0,
    });
    assert.equal(exceptions.length, 1);
    assert.equal(
      exceptions[0].kind,
      PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed,
    );

    // Running syncPaymentRefundsFromGateway again stays idempotent
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        cleanGateway.gateway,
        payment.paymentId,
        providerPaymentId,
      ),
      'synced',
    );
    assert.equal(
      (
        await db.all('SELECT id FROM payment_refunds WHERE payment_id = $1', [
          payment.paymentId,
        ])
      ).length,
      1,
    );
  });

  it('verifyPayment treats Razorpay status refunded + captured=true as captured and syncs refunds instead of silently dropping', async () => {
    const razorpay = createScriptedRazorpay();
    let currentTime = new Date('2026-10-10T09:00:00Z');
    const server = await startTestServer({
      now: () => currentTime,
      paymentGateway: razorpay.gateway,
      razorpayWebhookSecret: WEBHOOK_SECRET,
      financeAdminEmails: ['finance@sridha.test'],
    });
    cleanups.push(() => server.close());

    const order = await checkoutConfirmedOrExpired(
      server,
      'verify.ref@sridha.test',
    );
    const providerPaymentId = `pay_verify_ref_${randomUUID().slice(0, 8)}`;

    // Expire the hold first so capture after expiry produces CAPTURED_THEN_REFUNDED when already refunded
    currentTime = new Date(currentTime.getTime() + 45 * 60 * 1000);
    razorpay.payments.set(providerPaymentId, {
      id: providerPaymentId,
      orderId: order.orderId,
      status: 'refunded',
      amountPaise: order.amountPaise,
      currency: 'INR',
      captured: true,
      amountRefundedPaise: order.amountPaise,
    });
    razorpay.paymentRefunds.set(providerPaymentId, [
      {
        id: 'rfnd_verify_full_1',
        paymentId: providerPaymentId,
        amountPaise: order.amountPaise,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_verify_full_1',
      },
    ]);

    const verification = await verifyPayment(
      {
        db: server.db,
        config: server.config,
        mailer: server.mailer,
        now: () => server.clock.now(),
      },
      razorpay.gateway,
      {
        paymentId: order.paymentId,
        providerOrderId: order.orderId,
        providerPaymentId,
        signature: signFakePayment(order.orderId, providerPaymentId),
      },
    );
    assert.equal(verification.status, 'PAID');

    const exceptions = await listPaymentExceptions(server.db, {
      status: 'OPEN',
      limit: 20,
      offset: 0,
    });
    assert.ok(
      exceptions.some(
        e =>
          e.paymentId === order.paymentId &&
          e.kind === PAYMENT_EXCEPTION_KIND.capturedThenRefunded,
      ),
    );
    const syncRow = await findPaymentRefundSync(server.db, order.paymentId);
    assert.equal(syncRow?.refundsFound, 1);
  });

  it('reconcileRefundedCaptures executes two tiers with persistent keyset cursors, stops before failures for retry, and flags old confirmed seats without revoking', async () => {
    const razorpay = createScriptedRazorpay();
    let now = new Date('2026-10-10T10:00:00Z');
    const { db } = await setupMemoryDb(() => now);
    cleanups.push(() => db.close());

    // Create two recent (<90d) payments sharing the EXACT same paid_at (boundary tie check)
    // and one old (>90d) confirmed payment.
    const recent1 = await createQuotedPayment(db, {
      at: new Date('2026-10-05T10:00:00Z'),
    });
    const recent2 = await createQuotedPayment(db, {
      at: new Date('2026-10-05T10:00:00Z'),
    });
    const oldPayment = await createQuotedPayment(db, {
      at: new Date('2026-06-01T10:00:00Z'),
    });

    await captureQuotedPayment(db, recent1, new Date('2026-10-05T10:00:00Z'));
    await captureQuotedPayment(db, recent2, new Date('2026-10-05T10:00:00Z'));
    await captureQuotedPayment(
      db,
      oldPayment,
      new Date('2026-06-01T10:00:00Z'),
    );

    const providerIdOf = async (paymentId: string) =>
      String(
        (
          await db.get<{ provider_payment_id: string }>(
            'SELECT provider_payment_id FROM payments WHERE id = $1',
            [paymentId],
          )
        )?.provider_payment_id,
      );
    const pid1 = await providerIdOf(recent1.paymentId);
    const pid2 = await providerIdOf(recent2.paymentId);
    const pidOld = await providerIdOf(oldPayment.paymentId);

    // Put a missed full refund at Razorpay on oldPayment and a transient failure on the 2nd recent payment
    const sortedRecentIds = [recent1.paymentId, recent2.paymentId].sort();
    const firstRecentPid =
      sortedRecentIds[0] === recent1.paymentId ? pid1 : pid2;
    const secondRecentPid =
      sortedRecentIds[0] === recent1.paymentId ? pid2 : pid1;

    razorpay.paymentRefunds.set(firstRecentPid, []);
    razorpay.paymentRefunds.set(pidOld, [
      {
        id: 'rfnd_historical_1',
        paymentId: pidOld,
        amountPaise: oldPayment.amountPaise,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_historical_1',
      },
    ]);

    const originalFetch = razorpay.gateway.fetchPaymentRefunds;
    let failSecond = true;
    razorpay.gateway.fetchPaymentRefunds = async providerPaymentId => {
      if (failSecond && providerPaymentId === secondRecentPid) {
        return null;
      }
      return originalFetch(providerPaymentId);
    };

    // Run 1: daily batchSize 1 (forces pagination + keyset cursor on equal paid_at),
    // and historical batchSize 1
    const run1 = await reconcileRefundedCaptures(
      { db, now: () => now },
      razorpay.gateway,
      {
        dailyBatchSize: 1,
        historicalBatchSize: 1,
        rateLimitMs: 0,
      },
    );
    assert.equal(run1.dailyChecked, 1);
    assert.equal(run1.historicalChecked, 1);

    // Syncing Tier 2 immediately flagged oldPayment's missed full refund via applyPaymentEvent
    const openRightAfterRun1 = await listPaymentExceptions(db, {
      status: 'OPEN',
      limit: 20,
      offset: 0,
    });
    assert.ok(
      openRightAfterRun1.some(
        e =>
          e.paymentId === oldPayment.paymentId &&
          e.kind === PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed,
      ),
    );

    // Cursor saved for daily (has more pages) and historical cycle finished (rows === batchSize -> wait, batchSize 1 with 1 row means cursor saved, next run finishes cleanly)
    const cursorAfterRun1 = await getFinanceJobCursor(
      db,
      'refund_discovery_daily_90d',
    );
    assert.equal(cursorAfterRun1?.cursorPaymentId, sortedRecentIds[0]);

    // Run 2: daily tries secondRecentPid and fails -> cursor must NOT advance past firstRecent!
    const run2 = await reconcileRefundedCaptures(
      { db, now: () => now },
      razorpay.gateway,
      {
        dailyBatchSize: 1,
        historicalBatchSize: 1,
        rateLimitMs: 0,
      },
    );
    assert.equal(run2.skipped, 1);
    const cursorAfterFailure = await getFinanceJobCursor(
      db,
      'refund_discovery_daily_90d',
    );
    assert.equal(cursorAfterFailure?.cursorPaymentId, sortedRecentIds[0]);

    // Recover gateway and complete cycle -> now retries secondRecentPid cleanly and finishes
    failSecond = false;
    const run3 = await reconcileRefundedCaptures(
      { db, now: () => now },
      razorpay.gateway,
      {
        dailyBatchSize: 2,
        historicalBatchSize: 2,
        rateLimitMs: 0,
      },
    );
    assert.equal(run3.dailyChecked, 1);
    assert.equal(run3.skipped, 0);

    const finishedDaily = await getFinanceJobCursor(
      db,
      'refund_discovery_daily_90d',
    );
    assert.equal(finishedDaily?.cursorPaymentId, null);
    assert.ok(finishedDaily?.lastRunAt);

    // Run 4 within 24h without force -> respects daily & historical interval gating
    now = new Date(now.getTime() + HOUR_MS);
    const run4 = await reconcileRefundedCaptures(
      { db, now: () => now },
      razorpay.gateway,
      { rateLimitMs: 0 },
    );
    assert.equal(run4.dailyChecked, 0);
    assert.equal(run4.historicalChecked, 0);

    // Advancing 24h unlocks daily & historical sweep again
    now = new Date(now.getTime() + DAY_MS);
    const run5 = await reconcileRefundedCaptures(
      { db, now: () => now },
      razorpay.gateway,
      { rateLimitMs: 0, forceDaily: true },
    );
    assert.equal(run5.dailyChecked, 2);

    // Old confirmed seat remained CONFIRMED and has REFUNDED_AFTER_SEAT_CONFIRMED exception
    const oldSeat = await findSeatOfPayment(db, oldPayment.paymentId);
    assert.equal(oldSeat?.status, 'CONFIRMED');
  });

  it('calls flagRefundAfterConfirmedSeat from requestRefund (synchronous processed), reconcilePendingRefunds, and refundsDesk CONFIRM_PROCESSED', async () => {
    const razorpay = createScriptedRazorpay();
    let now = new Date(TEST_PAID_AT.getTime() + 120_000);
    const { db, actor } = await setupMemoryDb(() => now);
    cleanups.push(() => db.close());

    // Path 1: requestRefund returns synchronous processed
    const p1 = await createQuotedPayment(db, { at: TEST_PAID_AT });
    await captureQuotedPayment(db, p1, TEST_PAID_AT);
    razorpay.state.refundResult = req => ({
      outcome: 'created',
      refund: {
        id: 'rfnd_sync_proc_1',
        paymentId: req.providerPaymentId,
        amountPaise: req.amountPaise,
        currency: 'INR',
        receipt: req.receipt,
        status: 'processed',
      },
    });
    await requestRefund(
      { db, now: () => now },
      razorpay.gateway,
      actor,
      p1.paymentId,
      {
        amountPaise: p1.amountPaise,
        reason: 'Synchronous refund test',
      },
    );

    // Path 2: reconcilePendingRefunds settles pending refund -> processed
    const p2 = await createQuotedPayment(db, { at: TEST_PAID_AT });
    await captureQuotedPayment(db, p2, TEST_PAID_AT);
    razorpay.state.refundResult = req => ({
      outcome: 'created',
      refund: {
        id: 'rfnd_pending_to_proc_2',
        paymentId: req.providerPaymentId,
        amountPaise: req.amountPaise,
        currency: 'INR',
        receipt: req.receipt,
        status: 'pending',
      },
    });
    await requestRefund(
      { db, now: () => now },
      razorpay.gateway,
      actor,
      p2.paymentId,
      {
        amountPaise: p2.amountPaise,
        reason: 'Pending then settled',
      },
    );
    const receipt2 = razorpay.refundRequests.at(-1)!.receipt;
    const p2ProviderId = String(
      (
        await db.get<{ provider_payment_id: string }>(
          'SELECT provider_payment_id FROM payments WHERE id = $1',
          [p2.paymentId],
        )
      )?.provider_payment_id,
    );
    razorpay.refunds.set('rfnd_pending_to_proc_2', {
      id: 'rfnd_pending_to_proc_2',
      paymentId: p2ProviderId,
      amountPaise: p2.amountPaise,
      currency: 'INR',
      receipt: receipt2,
      status: 'processed',
    });
    now = new Date(now.getTime() + HOUR_MS);
    await reconcilePendingRefunds({ db, now: () => now }, razorpay.gateway, {
      olderThanMinutes: 0,
    });

    // Path 3: refundsDesk CONFIRM_PROCESSED
    const p3 = await createQuotedPayment(db, { at: TEST_PAID_AT });
    await captureQuotedPayment(db, p3, TEST_PAID_AT);
    razorpay.state.refundResult = () => ({ outcome: 'unknown' });
    const req3 = await requestRefund(
      { db, now: () => now },
      razorpay.gateway,
      actor,
      p3.paymentId,
      { amountPaise: p3.amountPaise, reason: 'Review desk test' },
    );
    await markRefundRequiresReview(
      db,
      { id: req3.refund.id, reason: 'Timed out' },
      now.toISOString(),
    );
    const receipt3 = razorpay.refundRequests.at(-1)!.receipt;
    const p3ProviderId = String(
      (
        await db.get<{ provider_payment_id: string }>(
          'SELECT provider_payment_id FROM payments WHERE id = $1',
          [p3.paymentId],
        )
      )?.provider_payment_id,
    );
    razorpay.refunds.set('rfnd_desk_proc_3', {
      id: 'rfnd_desk_proc_3',
      paymentId: p3ProviderId,
      amountPaise: p3.amountPaise,
      currency: 'INR',
      receipt: receipt3,
      status: 'processed',
    });
    await resolveRefundException(
      db,
      razorpay.gateway,
      req3.refund.id,
      actor,
      {
        action: 'CONFIRM_PROCESSED',
        evidenceReference: 'RAZORPAY-TEST-03',
        notes: 'Verified processed refund in Razorpay',
        providerRefundId: 'rfnd_desk_proc_3',
      },
      now,
    );

    const openExceptions = await listPaymentExceptions(db, {
      status: 'OPEN',
      limit: 50,
      offset: 0,
    });
    for (const pid of [p1.paymentId, p2.paymentId, p3.paymentId]) {
      assert.ok(
        openExceptions.some(
          e =>
            e.paymentId === pid &&
            e.kind === PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed,
        ),
        `Missing REFUNDED_AFTER_SEAT_CONFIRMED for ${pid}`,
      );
    }
  });

  it('limits REFUNDED_AFTER_SEAT_CONFIRMED to finance staff and to SEAT_REVOKED or NO_ACTION, and frees the batch seat on SEAT_REVOKED', async () => {
    const razorpay = createScriptedRazorpay();
    const startTime = new Date('2026-10-10T09:00:00Z');
    const server = await startTestServer({
      now: () => startTime,
      paymentGateway: razorpay.gateway,
      razorpayWebhookSecret: WEBHOOK_SECRET,
      financeAdminEmails: ['finance@sridha.test'],
      operationsAdminEmails: ['ops@sridha.test'],
    });
    cleanups.push(() => server.close());

    // Reduce capacity of batch to 1 so we can prove SEAT_REVOKED releases capacity!
    await server.db.query('UPDATE batches SET capacity = 1 WHERE id = $1', [
      BATCH_ID,
    ]);

    const order = await checkoutConfirmedOrExpired(
      server,
      'rbac.seat@sridha.test',
    );
    const providerPaymentId = 'pay_rbac_seat_1';
    razorpay.payments.set(providerPaymentId, {
      id: providerPaymentId,
      orderId: order.orderId,
      status: 'captured',
      amountPaise: order.amountPaise,
      currency: 'INR',
      captured: true,
      amountRefundedPaise: 0,
    });

    const captureRes = await postWebhook(server.baseUrl, {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: providerPaymentId,
            order_id: order.orderId,
            amount: order.amountPaise,
            currency: 'INR',
            status: 'captured',
            captured: true,
          },
        },
      },
    });
    assert.equal(captureRes.status, 200);

    // Next student cannot check out while seat capacity is full (1/1)
    const { client: blockedStudent } = await server.signUpStudent(
      testStudent({ email: 'waiter@sridha.test' }),
    );
    const fullCheckout = await blockedStudent.request(
      'POST',
      '/api/payments/checkout',
      {
        kind: 'ENROLMENT',
        batchId: BATCH_ID,
        fullName: 'Waiter Student',
        email: 'waiter@sridha.test',
        mobile: '+91 98765 00001',
        state: 'Rajasthan',
        city: 'Jaipur',
        customerType: 'INDIVIDUAL',
        addressLine1: '13 Civil Lines',
        pinCode: '302006',
      },
      ORIGIN,
    );
    assert.equal(fullCheckout.status, 409);

    // Missed full refund processed webhook arrives -> REFUNDED_AFTER_SEAT_CONFIRMED opens, seat still CONFIRMED
    const refundRes = await postWebhook(server.baseUrl, {
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_after_seat_1',
            payment_id: providerPaymentId,
            amount: order.amountPaise,
            currency: 'INR',
            status: 'processed',
            receipt: 'rcpt_after_seat_1',
          },
        },
      },
    });
    assert.equal(refundRes.status, 200);

    const opsClient = await server.signInStaff('ops@sridha.test');
    const finClient = await server.signInStaff('finance@sridha.test');

    const listed = await finClient.request(
      'GET',
      '/api/finance/payment-exceptions?status=OPEN',
      undefined,
      ORIGIN,
    );
    assert.equal(listed.status, 200);
    assert.equal(listed.body.exceptions.length, 1);
    const excId = String(listed.body.exceptions[0].id);

    // Non-finance staff (OPERATIONS_ADMIN) gets 403
    const forbidden = await opsClient.request(
      'POST',
      `/api/finance/payment-exceptions/${excId}/resolve`,
      { resolution: 'SEAT_REVOKED', note: 'Trying without finance permission' },
      ORIGIN,
    );
    assert.equal(forbidden.status, 403);

    // REFUNDED and SEAT_CONFIRMED are strictly forbidden on REFUNDED_AFTER_SEAT_CONFIRMED
    for (const badResolution of ['REFUNDED', 'SEAT_CONFIRMED']) {
      const bad = await finClient.request(
        'POST',
        `/api/finance/payment-exceptions/${excId}/resolve`,
        { resolution: badResolution, note: 'Should be disallowed' },
        ORIGIN,
      );
      assert.equal(bad.status, 400);
    }

    // SEAT_REVOKED cancels seat and releases batch capacity!
    const revoked = await finClient.request(
      'POST',
      `/api/finance/payment-exceptions/${excId}/resolve`,
      {
        resolution: 'SEAT_REVOKED',
        note: 'Full refund verified, revoking student seat',
      },
      ORIGIN,
    );
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.exception.resolution, 'SEAT_REVOKED');

    const seatAfter = await server.db.get<{ status: string }>(
      `SELECT e.status FROM enrolments e
       JOIN payments p ON p.enrolment_id = e.id
       WHERE p.id = $1`,
      [order.paymentId],
    );
    assert.equal(seatAfter?.status, 'CANCELLED');

    // Now the blocked student can check out because seat was freed
    const freedCheckout = await blockedStudent.request(
      'POST',
      '/api/payments/checkout',
      {
        kind: 'ENROLMENT',
        batchId: BATCH_ID,
        fullName: 'Waiter Student',
        email: 'waiter@sridha.test',
        mobile: '+91 98765 00001',
        state: 'Rajasthan',
        city: 'Jaipur',
        customerType: 'INDIVIDUAL',
        addressLine1: '13 Civil Lines',
        pinCode: '302006',
      },
      ORIGIN,
    );
    assert.equal(freedCheckout.status, 201);
  });

  it('enforces all CAPTURED_THEN_REFUNDED SEAT_CONFIRMED safety gates and excludes both full & partial refunds from invoicing even after SEAT_CONFIRMED', async () => {
    const razorpay = createScriptedRazorpay();
    const now = new Date(TEST_LATER.getTime());
    const { db, actor } = await setupMemoryDb(() => now);
    cleanups.push(() => db.close());

    await recordTestApproval(db);
    const activation = await getInvoicingActivation(
      db,
      { invoicingEnabled: true },
      now,
    );
    assert.ok(activation.active);
    const approval = activation.approval;
    const emails = {
      webOrigin: TEST_WEB_ORIGIN,
      financeEmails: ['finance@sridha.test'],
    };

    // Scenario A: Confirmed seat + full refund -> PAYMENT_FULLY_REFUNDED & excluded
    const pFull = await createQuotedPayment(db, { at: TEST_PAID_AT });
    await captureQuotedPayment(db, pFull, TEST_PAID_AT);
    const pidFull = String(
      (
        await db.get<{ provider_payment_id: string }>(
          'SELECT provider_payment_id FROM payments WHERE id = $1',
          [pFull.paymentId],
        )
      )?.provider_payment_id,
    );
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_full_inv_1',
        eventType: 'refund.processed',
        providerPaymentId: pidFull,
        providerOrderId: null,
        amountPaise: null,
        currency: null,
        payload: {},
        refund: {
          id: 'rfnd_full_inv_1',
          paymentId: pidFull,
          amountPaise: pFull.amountPaise,
          currency: 'INR',
          receipt: 'rcpt_full_inv_1',
          status: 'processed',
        },
      },
    );
    await assert.rejects(
      () => issueInvoice({ db, now: () => now }, approval, pFull.paymentId),
      (err: unknown) =>
        err instanceof InvoiceIneligibleError &&
        err.reason === INVOICE_INELIGIBLE.fullyRefunded,
    );

    // Scenario B: Confirmed seat + partial PENDING/PROCESSED refund -> PAYMENT_PARTIALLY_REFUNDED & excluded
    const pPartial = await createQuotedPayment(db, { at: TEST_PAID_AT });
    await captureQuotedPayment(db, pPartial, TEST_PAID_AT);
    razorpay.state.refundResult = req => ({
      outcome: 'created',
      refund: {
        id: 'rfnd_partial_inv_1',
        paymentId: req.providerPaymentId,
        amountPaise: 1000,
        currency: 'INR',
        receipt: req.receipt,
        status: 'pending',
      },
    });
    await requestRefund(
      { db, now: () => now },
      razorpay.gateway,
      actor,
      pPartial.paymentId,
      { amountPaise: 1000, reason: 'Partial goodwill refund' },
    );
    await assert.rejects(
      () => issueInvoice({ db, now: () => now }, approval, pPartial.paymentId),
      (err: unknown) =>
        err instanceof InvoiceIneligibleError &&
        err.reason === INVOICE_INELIGIBLE.partiallyRefunded,
    );

    // Scenario C: CAPTURED_THEN_REFUNDED gates + SEAT_CONFIRMED on verified partial refund still blocks invoicing!
    const pCtrUnknown = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    const unknownOrderPid = 'pay_ctr_unknown_1';
    // Prior unmatched refund event arrives before capture -> fullyRefunded is null on CAPTURED_THEN_REFUNDED
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_ctr_unknown_pre_rfnd',
        eventType: 'refund.processed',
        providerPaymentId: unknownOrderPid,
        providerOrderId: null,
        amountPaise: null,
        currency: null,
        payload: {
          refund: { id: 'rfnd_unknown_pre_cap_1' },
        },
        refund: {
          id: 'rfnd_unknown_pre_cap_1',
          paymentId: unknownOrderPid,
          amountPaise: 500,
          currency: 'INR',
          receipt: null,
          status: 'processed',
        },
      },
    );
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.fetch,
        eventId: 'evt_ctr_unknown_cap',
        eventType: 'payment.captured',
        providerPaymentId: unknownOrderPid,
        providerOrderId: pCtrUnknown.orderId,
        amountPaise: pCtrUnknown.amountPaise,
        currency: 'INR',
        payload: { captured: true },
        providerAmountRefundedPaise: null,
      },
    );
    const [unknownExc] = (
      await listPaymentExceptions(db, { status: 'OPEN', limit: 20, offset: 0 })
    ).filter(e => e.paymentId === pCtrUnknown.paymentId);
    assert.ok(unknownExc);

    // 1) Rejects SEAT_CONFIRMED when fullyRefunded is null / reconciliation incomplete
    await assert.rejects(
      () =>
        resolvePaymentException(
          db,
          unknownExc.id,
          actor,
          { resolution: 'SEAT_CONFIRMED', note: 'Must fail while unknown' },
          now,
          emails,
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 400 &&
        !/Only a payment for a batch/.test(err.message),
    );

    // 2) Rejects SEAT_CONFIRMED when fullyRefunded is true (full refund)
    const pCtrFull = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    const fullCtrPid = 'pay_ctr_full_1';
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.fetch,
        eventId: 'evt_ctr_full_cap',
        eventType: 'payment.captured',
        providerPaymentId: fullCtrPid,
        providerOrderId: pCtrFull.orderId,
        amountPaise: pCtrFull.amountPaise,
        currency: 'INR',
        payload: { captured: true, amount_refunded: pCtrFull.amountPaise },
        providerAmountRefundedPaise: pCtrFull.amountPaise,
      },
    );
    const [fullExc] = (
      await listPaymentExceptions(db, { status: 'OPEN', limit: 20, offset: 0 })
    ).filter(e => e.paymentId === pCtrFull.paymentId);
    assert.ok(fullExc);
    await assert.rejects(
      () =>
        resolvePaymentException(
          db,
          fullExc.id,
          actor,
          { resolution: 'SEAT_CONFIRMED', note: 'Full refund cannot confirm' },
          now,
          emails,
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 400 &&
        /refunded in full/.test(err.message),
    );

    // Scenario D: CAPTURED_THEN_REFUNDED with partial amount, tested through:
    // - unsynced payment_refund_syncs (rejected)
    // - unmatched UNKNOWN_PAYMENT event present (rejected)
    // - synced + clean verified partial refund (SEAT_CONFIRMED succeeds!)
    // - invoice still rejected!
    const pCtrPartial = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    const partialCtrPid = 'pay_ctr_partial_1';
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_ctr_unmatched_pre_rfnd',
        eventType: 'refund.processed',
        providerPaymentId: partialCtrPid,
        providerOrderId: null,
        amountPaise: null,
        currency: null,
        payload: { refund: { id: 'rfnd_unmatched_stale_1' } },
        refund: {
          id: 'rfnd_unmatched_stale_1',
          paymentId: partialCtrPid,
          amountPaise: 500,
          currency: 'INR',
          receipt: null,
          status: 'processed',
        },
      },
    );
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.fetch,
        eventId: 'evt_ctr_partial_cap',
        eventType: 'payment.captured',
        providerPaymentId: partialCtrPid,
        providerOrderId: pCtrPartial.orderId,
        amountPaise: pCtrPartial.amountPaise,
        currency: 'INR',
        payload: { captured: true, amount_refunded: 2000 },
        providerAmountRefundedPaise: 2000,
      },
    );
    const [partialExc] = (
      await listPaymentExceptions(db, { status: 'OPEN', limit: 20, offset: 0 })
    ).filter(e => e.paymentId === pCtrPartial.paymentId);
    assert.ok(partialExc);

    // Rejects SEAT_CONFIRMED before sync completes
    await assert.rejects(
      () =>
        resolvePaymentException(
          db,
          partialExc.id,
          actor,
          { resolution: 'SEAT_CONFIRMED', note: 'No sync record yet' },
          now,
          emails,
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 400 &&
        !/Only a payment for a batch/.test(err.message),
    );

    // Sync returns rfnd_ctr_partial_1 (leaving rfnd_unmatched_stale_1 unmatched -> blocks SEAT_CONFIRMED)
    razorpay.paymentRefunds.set(partialCtrPid, [
      {
        id: 'rfnd_ctr_partial_1',
        paymentId: partialCtrPid,
        amountPaise: 2000,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_ctr_partial_1',
      },
    ]);
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        razorpay.gateway,
        pCtrPartial.paymentId,
        partialCtrPid,
      ),
      'synced',
    );
    await assert.rejects(
      () =>
        resolvePaymentException(
          db,
          partialExc.id,
          actor,
          {
            resolution: 'SEAT_CONFIRMED',
            note: 'Unmatched refund event exists',
          },
          now,
          emails,
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 400 &&
        /Unmatched refund events remain/.test(err.message),
    );

    // Now test clean verified partial CAPTURED_THEN_REFUNDED with NO unmatched events
    const pCtrClean = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    const cleanCtrPid = 'pay_ctr_clean_1';
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.fetch,
        eventId: 'evt_ctr_clean_cap',
        eventType: 'payment.captured',
        providerPaymentId: cleanCtrPid,
        providerOrderId: pCtrClean.orderId,
        amountPaise: pCtrClean.amountPaise,
        currency: 'INR',
        payload: { captured: true, amount_refunded: 2000 },
        providerAmountRefundedPaise: 2000,
      },
    );
    razorpay.paymentRefunds.set(cleanCtrPid, [
      {
        id: 'rfnd_ctr_clean_1',
        paymentId: cleanCtrPid,
        amountPaise: 2000,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_ctr_clean_1',
      },
    ]);
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        razorpay.gateway,
        pCtrClean.paymentId,
        cleanCtrPid,
      ),
      'synced',
    );
    const [cleanExc] = (
      await listPaymentExceptions(db, { status: 'OPEN', limit: 20, offset: 0 })
    ).filter(e => e.paymentId === pCtrClean.paymentId);

    const resolvedClean = await resolvePaymentException(
      db,
      cleanExc.id,
      actor,
      {
        resolution: 'SEAT_CONFIRMED',
        note: 'Verified ₹20 partial refund only; confirming student seat',
      },
      now,
      emails,
    );
    assert.equal(resolvedClean.resolution, 'SEAT_CONFIRMED');

    const cleanSeat = await findSeatOfPayment(db, pCtrClean.paymentId);
    assert.equal(cleanSeat?.status, 'CONFIRMED');

    // Invoice eligibility MUST still reject this payment until credit notes exist!
    await assert.rejects(
      () => issueInvoice({ db, now: () => now }, approval, pCtrClean.paymentId),
      (err: unknown) =>
        err instanceof InvoiceIneligibleError &&
        err.reason === INVOICE_INELIGIBLE.partiallyRefunded,
    );

    const awaiting = await listPaymentIdsAwaitingInvoice(db, {
      effectiveFrom: approval.effectiveFrom,
      now: now.toISOString(),
      limit: 50,
    });
    for (const blockedPid of [
      pFull.paymentId,
      pPartial.paymentId,
      pCtrFull.paymentId,
      pCtrPartial.paymentId,
      pCtrClean.paymentId,
    ]) {
      assert.equal(
        awaiting.includes(blockedPid),
        false,
        `Refunded payment ${blockedPid} leaked into invoice awaiting queue`,
      );
    }

    const reconciled = await reconcileMissingInvoices({
      db,
      now: () => now,
      config: loadConfig({ NODE_ENV: 'test', INVOICING_ENABLED: 'true' }),
    });
    assert.equal(reconciled.active, true);
    assert.equal(reconciled.processed, 0);
  });

  it('does not flag a duplicate payment, keeps a malformed or cross-payment sync rejected, refuses SEAT_CONFIRMED before a sync, and drops a synced payment from the urgent queue', async () => {
    const razorpay = createScriptedRazorpay();
    let now = new Date(TEST_PAID_AT.getTime());
    const { db, actor } = await setupMemoryDb(() => now);
    cleanups.push(() => db.close());
    const emails = {
      webOrigin: TEST_WEB_ORIGIN,
      financeEmails: ['finance@sridha.test'],
    };

    // 1. Duplicate payment sharing a confirmed seat (CAPTURED_FOR_CONFIRMED_SEAT)
    // must NEVER open REFUNDED_AFTER_SEAT_CONFIRMED or allow SEAT_REVOKED to cancel P1's seat
    const p1 = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_p1_cap_orig',
        eventType: 'payment.captured',
        providerPaymentId: 'pay_orig_seat_1',
        providerOrderId: p1.orderId,
        amountPaise: p1.amountPaise,
        currency: 'INR',
        payload: {},
      },
    );
    const p2Order = `order_${randomUUID()}`;
    const p2Id = randomUUID();
    const p1Row = await db.get<{ user_id: string }>(
      'SELECT user_id FROM payments WHERE id = $1',
      [p1.paymentId],
    );
    await insertPayment(db, {
      id: p2Id,
      userId: String(p1Row?.user_id),
      enrolmentId: p1.enrolmentId,
      preRegistrationId: null,
      testAttemptId: null,
      amountPaise: p1.amountPaise,
      currency: 'INR',
      provider: 'RAZORPAY',
      providerOrderId: p2Order,
      status: 'CREATED',
      billingName: 'Dup Buyer',
      billingEmail: 'dup@example.com',
      billingMobile: '+91 98765 43210',
      billingState: 'Maharashtra',
      billingCity: 'Mumbai',
      customerType: 'INDIVIDUAL',
      addressLine1: '42 Worli Seaface',
      addressLine2: null,
      pinCode: '400030',
      billingStateCode: '27',
      businessLegalName: null,
      gstin: null,
      gstinStateCode: null,
      gstinCheck: null,
      purchaseOrderReference: null,
      itemDescription: 'Rectification of Errors Batch',
      itemTopicId: 'topic_accounts_rectification_of_errors_class_11',
      itemBatchId: BATCH_ID,
      unitPricePaise: p1.amountPaise,
      timestamp: TEST_PAID_AT.toISOString(),
    });
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_p2_cap_dup',
        eventType: 'payment.captured',
        providerPaymentId: 'pay_dup_seat_2',
        providerOrderId: p2Order,
        amountPaise: p1.amountPaise,
        currency: 'INR',
        payload: {},
      },
    );
    razorpay.state.refundResult = req => ({
      outcome: 'created',
      refund: {
        id: 'rfnd_dup_full_2',
        paymentId: req.providerPaymentId,
        amountPaise: req.amountPaise,
        currency: 'INR',
        receipt: req.receipt,
        status: 'processed',
      },
    });
    await requestRefund({ db, now: () => now }, razorpay.gateway, actor, p2Id, {
      amountPaise: p1.amountPaise,
      reason: 'Duplicate payment refund',
    });

    const p2Exceptions = (
      await listPaymentExceptions(db, { status: 'OPEN', limit: 50, offset: 0 })
    ).filter(e => e.paymentId === p2Id);
    assert.deepEqual(
      p2Exceptions.map(e => e.kind),
      [PAYMENT_EXCEPTION_KIND.capturedForConfirmedSeat],
    );
    assert.equal(
      (await listFullyRefundedConfirmedSeats(db)).some(r => r.id === p2Id),
      false,
    );
    const futureCutoff = new Date(
      TEST_PAID_AT.getTime() + 100 * DAY_MS,
    ).toISOString();
    assert.equal(
      (
        await listOlderConfirmedPaymentsForRefundCheck(db, {
          beforeIso: futureCutoff,
          cursorPaidAt: null,
          cursorPaymentId: null,
          limit: 50,
        })
      ).some(r => r.id === p2Id),
      false,
    );
    assert.equal(
      (await findSeatOfPayment(db, p1.paymentId))?.status,
      'CONFIRMED',
    );

    // 2. Second syncPaymentRefundsFromGateway call MUST STILL return 'rejected'
    // when the exact same malformed or cross-payment refund persists at Razorpay
    const pMal = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_mal_cap',
        eventType: 'payment.captured',
        providerPaymentId: 'pay_mal_target_1',
        providerOrderId: pMal.orderId,
        amountPaise: pMal.amountPaise,
        currency: 'INR',
        payload: {},
      },
    );
    razorpay.paymentRefunds.set('pay_mal_target_1', [
      {
        id: 'rfnd_cross_payment_1',
        // Cross-payment refund belonging to pay_orig_seat_1 returned under pay_mal_target_1!
        paymentId: 'pay_orig_seat_1',
        amountPaise: 500,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_cross_1',
      },
    ]);
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        razorpay.gateway,
        pMal.paymentId,
        'pay_mal_target_1',
      ),
      'rejected',
    );
    // Repeated sync with same cached REJECTED_MISMATCH event MUST remain 'rejected' (never falsely 'synced')
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        razorpay.gateway,
        pMal.paymentId,
        'pay_mal_target_1',
      ),
      'rejected',
    );
    assert.equal(await findPaymentRefundSync(db, pMal.paymentId), null);

    // 3. Partial refund before capture without amount_refunded sets fullyRefunded=false,
    // yet SEAT_CONFIRMED MUST still reject until syncedSinceException AND urgent tier
    // stops re-polling once synced!
    const pPrePart = await createQuotedEnrolmentPayment(db, TEST_PAID_AT);
    const prePartPid = 'pay_pre_part_1';
    await applyPaymentEvent(
      { db, now: () => now },
      {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: 'evt_pre_part_cap',
        eventType: 'payment.captured',
        providerPaymentId: prePartPid,
        providerOrderId: pPrePart.orderId,
        amountPaise: pPrePart.amountPaise,
        currency: 'INR',
        payload: { captured: true, amount_refunded: 1500 },
        providerAmountRefundedPaise: 1500,
      },
    );
    const [prePartExc] = (
      await listPaymentExceptions(db, { status: 'OPEN', limit: 50, offset: 0 })
    ).filter(e => e.paymentId === pPrePart.paymentId);
    assert.ok(prePartExc);

    // Mark refund record directly as active partial and force details.fullyRefunded = false
    // without syncing since exception -> SEAT_CONFIRMED must still require sync!
    await recordProviderRefunds({ db, now: () => now }, prePartPid, [
      {
        id: 'rfnd_pre_part_1',
        paymentId: prePartPid,
        amountPaise: 1500,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_pre_part_1',
      },
    ]);
    await assert.rejects(
      () =>
        resolvePaymentException(
          db,
          prePartExc.id,
          actor,
          { resolution: 'SEAT_CONFIRMED', note: 'Must fail before sync' },
          now,
          emails,
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 400 &&
        /reconciliation is incomplete/.test(err.message),
    );
    // Before sync, it appears in urgent queue
    assert.ok(
      (await listPaymentsAwaitingProviderRefunds(db, 50)).some(
        r => r.id === pPrePart.paymentId,
      ),
    );

    now = new Date(now.getTime() + 10_000);
    razorpay.paymentRefunds.set(prePartPid, [
      {
        id: 'rfnd_pre_part_1',
        paymentId: prePartPid,
        amountPaise: 1500,
        currency: 'INR',
        status: 'processed',
        receipt: 'rcpt_pre_part_1',
      },
    ]);
    assert.equal(
      await syncPaymentRefundsFromGateway(
        { db, now: () => now },
        razorpay.gateway,
        pPrePart.paymentId,
        prePartPid,
      ),
      'synced',
    );
    // After sync, urgent tier drops it so it cannot starve newer cases
    assert.equal(
      (await listPaymentsAwaitingProviderRefunds(db, 50)).some(
        r => r.id === pPrePart.paymentId,
      ),
      false,
    );
    // Now SEAT_CONFIRMED succeeds!
    const confirmed = await resolvePaymentException(
      db,
      prePartExc.id,
      actor,
      { resolution: 'SEAT_CONFIRMED', note: 'Verified after sync' },
      now,
      emails,
    );
    assert.equal(confirmed.resolution, 'SEAT_CONFIRMED');
  });

  it('startFinanceJobs starts cleanly and cancels scheduled timers on stop', async () => {
    const razorpay = createScriptedRazorpay();
    const server = await startTestServer({ paymentGateway: razorpay.gateway });
    cleanups.push(() => server.close());

    const stop = startFinanceJobs(
      {
        db: server.db,
        now: () => server.clock.now(),
        config: server.config,
      },
      razorpay.gateway,
    );
    stop();
  });
});
