import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import type { AppContext } from '../../app/context.js';
import { loadConfig } from '../../config/env.js';
import { seedCatalogue } from '../../db/catalogueSeed.js';
import { openDatabase, type Database } from '../../db/client.js';
import { openApplicationDatabase } from '../../db/startup.js';
import { ApiError } from '../../http/errors.js';
import { createScriptedRazorpay } from '../../test/fakeRazorpay.js';
import {
  asPostgresAdmin,
  postgresSuite,
  postgresUrl,
} from '../../test/postgres.js';
import { resolvePaymentException } from '../finance/paymentExceptions.service.js';
import { applyPaymentEvent, EVENT_SOURCE } from './payments.lifecycle.js';
import {
  reconcileRefundedCaptures,
  syncPaymentRefundsFromGateway,
} from './payments.providerRefunds.js';
import {
  findPaymentRefundSync,
  findSeatOfPayment,
  getFinanceJobCursor,
  PAYMENT_EXCEPTION_KIND,
} from './payments.repository.js';
import { createCheckout, createCheckoutSchema } from './payments.service.js';

// Real PostgreSQL 16+ concurrency and restricted applicationRole proof
// for provider refund sync, concurrent capture/refund webhook race,
// payment-exception locking, and two-tier job cursors.

const local = { mode: 'disable' as const, ca: null };
const START = new Date('2026-10-10T09:00:00Z');
const BATCH = 'batch_accountancy_rectification_of_errors_class_11_b2';

describe(
  'Provider refund reconciliation and concurrency on real PostgreSQL',
  postgresSuite('providerRefunds.postgres'),
  () => {
    const suffix = randomBytes(5).toString('hex');
    const database = `sridha_pref_test_${suffix}`;
    const password = randomBytes(18).toString('hex');
    const owner = { name: `sridha_t_pown_${suffix}`, password };
    const app = { name: `sridha_t_papp_${suffix}`, password };
    let ownerDb: Database;
    let db: Database;
    let context: AppContext;
    const razorpay = createScriptedRazorpay();

    const checkout = (email: string) =>
      createCheckout(
        context,
        razorpay.gateway,
        createCheckoutSchema.parse({
          kind: 'ENROLMENT',
          batchId: BATCH,
          fullName: 'Asha Verma',
          email,
          mobile: '+91 98765 43210',
          state: 'Rajasthan',
          city: 'Jaipur',
          customerType: 'INDIVIDUAL',
          addressLine1: '12 Civil Lines',
          pinCode: '302006',
        }),
      );

    before(async () => {
      for (const user of [owner, app]) {
        await asPostgresAdmin(
          `CREATE ROLE ${user.name} LOGIN PASSWORD '${user.password}'`,
        );
      }
      await asPostgresAdmin(`CREATE DATABASE ${database} OWNER ${owner.name}`);
      db = await openApplicationDatabase({
        databaseUrl: postgresUrl(database, app),
        migrationDatabaseUrl: postgresUrl(database, owner),
        databaseTls: local,
        pgMaxConnections: 25,
      });
      ownerDb = await openDatabase(postgresUrl(database, owner), 2, local);
      await seedCatalogue(ownerDb);
      await ownerDb.query('UPDATE batches SET capacity = 50 WHERE id = $1', [
        BATCH,
      ]);
      context = {
        db,
        config: loadConfig({
          NODE_ENV: 'test',
          WEB_ORIGIN: 'http://localhost:5173',
        }),
        mailer: null,
        now: () => START,
      };
    });

    after(async () => {
      await db?.close();
      await ownerDb?.close();
      await asPostgresAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      for (const user of [owner, app]) {
        await asPostgresAdmin(`DROP ROLE IF EXISTS ${user.name}`);
      }
    });

    it('never loses REFUNDED_AFTER_SEAT_CONFIRMED or CAPTURED_THEN_REFUNDED when capture and full-refund webhooks race under READ COMMITTED', async () => {
      for (let round = 0; round < 5; round += 1) {
        const order = await checkout(`race.${round}.${suffix}@example.com`);
        const amountPaise = Number(order.amount.amountPaise);
        const orderId = String(order.provider.orderId);
        const providerPaymentId = `pay_pg_race_${suffix}_${round}`;

        // Script gateway refund in case CAPTURED_THEN_REFUNDED + sync runs next
        razorpay.paymentRefunds.set(providerPaymentId, [
          {
            id: `rfnd_pg_race_${suffix}_${round}`,
            paymentId: providerPaymentId,
            amountPaise,
            currency: 'INR',
            receipt: null,
            status: 'processed',
          },
        ]);

        // Fire payment.captured and refund.processed on separate real PG connections simultaneously
        await Promise.all([
          applyPaymentEvent(
            { db, now: () => START },
            {
              provider: 'RAZORPAY',
              source: EVENT_SOURCE.webhook,
              eventId: `evt_pg_cap_${suffix}_${round}`,
              eventType: 'payment.captured',
              providerPaymentId,
              providerOrderId: orderId,
              amountPaise,
              currency: 'INR',
              payload: {},
            },
          ),
          applyPaymentEvent(
            { db, now: () => START },
            {
              provider: 'RAZORPAY',
              source: EVENT_SOURCE.webhook,
              eventId: `evt_pg_rfnd_${suffix}_${round}`,
              eventType: 'refund.processed',
              providerPaymentId,
              providerOrderId: null,
              amountPaise: null,
              currency: null,
              payload: {
                refund: { id: `rfnd_pg_race_${suffix}_${round}` },
              },
              refund: {
                id: `rfnd_pg_race_${suffix}_${round}`,
                paymentId: providerPaymentId,
                amountPaise,
                currency: 'INR',
                receipt: null,
                status: 'processed',
              },
            },
          ),
        ]);

        // Finish any deferred import after the race (just like the periodic job does)
        await reconcileRefundedCaptures(
          { db, now: () => START },
          razorpay.gateway,
          { rateLimitMs: 0, forceDaily: true },
        );

        const kinds = (
          await db.all<{ kind: string }>(
            'SELECT kind FROM payment_exceptions WHERE payment_id = $1',
            [order.paymentId],
          )
        ).map(r => r.kind);

        // One of the two exact integrity exceptions MUST exist; never a silent unflagged refunded seat
        assert.ok(
          kinds.includes(PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed) ||
            kinds.includes(PAYMENT_EXCEPTION_KIND.capturedThenRefunded),
          `round ${round}: missing exception, got ${JSON.stringify(kinds)}`,
        );

        // Regardless of race order, the seat cannot be left silently CONFIRMED without an exception
        const seat = await findSeatOfPayment(db, order.paymentId);
        if (seat?.status === 'CONFIRMED') {
          assert.ok(
            kinds.includes(PAYMENT_EXCEPTION_KIND.refundedAfterSeatConfirmed),
            `round ${round}: seat CONFIRMED without REFUNDED_AFTER_SEAT_CONFIRMED`,
          );
        }
      }
    });

    it('runs two-tier cursor/sync persistence under restricted applicationRole and serializes concurrent exception resolution', async () => {
      const order = await checkout(`lock.${suffix}@example.com`);
      const amountPaise = Number(order.amount.amountPaise);
      const orderId = String(order.provider.orderId);
      const providerPaymentId = `pay_pg_lock_${suffix}`;
      const partialPaise = Math.floor(amountPaise / 4);

      const staffId = randomUUID();
      await db.query(
        `INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
         VALUES ($1, $2, NULL, 'FINANCE_ADMIN', $3, $3)`,
        [staffId, `fin.${staffId}@sridha.test`, START.toISOString()],
      );
      const actor = { userId: staffId, role: 'FINANCE_ADMIN' as const };
      const emails = {
        webOrigin: 'http://localhost:5173',
        financeEmails: ['finance@sridha.test'],
      };

      // Capture payment that already had a partial refund at Razorpay
      await applyPaymentEvent(
        { db, now: () => START },
        {
          provider: 'RAZORPAY',
          source: EVENT_SOURCE.fetch,
          eventId: `evt_pg_cap_part_${suffix}`,
          eventType: 'payment.captured',
          providerPaymentId,
          providerOrderId: orderId,
          amountPaise,
          currency: 'INR',
          payload: { captured: true, amount_refunded: partialPaise },
          providerAmountRefundedPaise: partialPaise,
        },
      );

      const exc = await db.get<{ id: string }>(
        `SELECT id FROM payment_exceptions
         WHERE payment_id = $1 AND kind = 'CAPTURED_THEN_REFUNDED'`,
        [order.paymentId],
      );
      assert.ok(exc?.id);

      // Sync verified partial refund as applicationRole -> populates payment_refund_syncs
      razorpay.paymentRefunds.set(providerPaymentId, [
        {
          id: `rfnd_pg_part_${suffix}`,
          paymentId: providerPaymentId,
          amountPaise: partialPaise,
          currency: 'INR',
          receipt: null,
          status: 'processed',
        },
      ]);
      const syncStatus = await syncPaymentRefundsFromGateway(
        { db, now: () => START },
        razorpay.gateway,
        order.paymentId,
        providerPaymentId,
      );
      assert.equal(syncStatus, 'synced');
      assert.equal(
        (await findPaymentRefundSync(db, order.paymentId))?.refundsFound,
        1,
      );

      // Concurrent staff resolutions serialize on row lock: one wins, one gets 409
      const [r1, r2] = await Promise.allSettled([
        resolvePaymentException(
          db,
          exc.id,
          actor,
          { resolution: 'SEAT_CONFIRMED', note: 'Staff A confirms partial' },
          START,
          emails,
        ),
        resolvePaymentException(
          db,
          exc.id,
          actor,
          { resolution: 'NO_ACTION', note: 'Staff B resolves simultaneously' },
          START,
          emails,
        ),
      ]);
      const fulfilled = [r1, r2].filter(r => r.status === 'fulfilled');
      const rejected = [r1, r2].filter(r => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.ok(
        rejected[0].reason instanceof ApiError &&
          rejected[0].reason.status === 409,
      );

      // Two-tier sweep runs and persists cursor under restricted applicationRole
      await reconcileRefundedCaptures(
        { db, now: () => START },
        razorpay.gateway,
        { rateLimitMs: 0, forceDaily: true, forceHistorical: true },
      );
      const cursor = await getFinanceJobCursor(
        db,
        'refund_discovery_daily_90d',
      );
      assert.ok(cursor?.lastRunAt);

      // Restricted applicationRole still cannot DELETE sync/cursor/exception rows where protected
      await assert.rejects(() =>
        db.query('DELETE FROM payment_exceptions WHERE id = $1', [exc.id]),
      );
      await assert.rejects(() =>
        db.query('DELETE FROM payment_refund_syncs WHERE payment_id = $1', [
          order.paymentId,
        ]),
      );
      await assert.rejects(() =>
        db.query(
          `DELETE FROM finance_job_cursors WHERE job_name = 'refund_discovery_daily_90d'`,
        ),
      );
    });
  },
);
