import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import type { AppContext } from '../../app/context.js';
import { loadConfig } from '../../config/env.js';
import { seedCatalogue } from '../../db/catalogueSeed.js';
import { openDatabase, transaction, type Database } from '../../db/client.js';
import { openApplicationDatabase } from '../../db/startup.js';
import { ApiError, ERROR_CODE } from '../../http/errors.js';
import { createScriptedRazorpay } from '../../test/fakeRazorpay.js';
import {
  asPostgresAdmin,
  postgresSuite,
  postgresUrl,
} from '../../test/postgres.js';
import { resolvePaymentException } from '../finance/paymentExceptions.service.js';
import { applyPaymentEvent, EVENT_SOURCE } from './payments.lifecycle.js';
import { reopenPreRegistrationForPayment } from './payments.repository.js';
import { createCheckout, createCheckoutSchema } from './payments.service.js';

// Real PostgreSQL proof of the two races this hardening closes: a second
// checkout racing the capture that confirms a pre-registration (D7), and two
// staff resolving the same seat revocation at once (D2).

const local = { mode: 'disable' as const, ca: null };
const START = new Date('2026-10-10T09:00:00Z');
const BATCH = 'batch_accountancy_rectification_of_errors_class_11_b2';
const TOPIC = 'topic_physics_ray_optics_class_12';

describe(
  'Payment hardening races on real PostgreSQL',
  postgresSuite('paymentHardening.postgres'),
  () => {
    const suffix = randomBytes(5).toString('hex');
    const database = `sridha_phard_test_${suffix}`;
    const password = randomBytes(18).toString('hex');
    const owner = { name: `sridha_t_hown_${suffix}`, password };
    const app = { name: `sridha_t_happ_${suffix}`, password };
    let ownerDb: Database;
    let db: Database;
    let context: AppContext;
    const razorpay = createScriptedRazorpay();

    const input = (email: string, kind: 'ENROLMENT' | 'PRE_REGISTRATION') =>
      createCheckoutSchema.parse({
        kind,
        ...(kind === 'ENROLMENT' ? { batchId: BATCH } : { topicId: TOPIC }),
        fullName: 'Asha Verma',
        email,
        mobile: '+91 98765 43210',
        state: 'Rajasthan',
        city: 'Jaipur',
        customerType: 'INDIVIDUAL',
        addressLine1: '12 Civil Lines',
        pinCode: '302006',
      });

    const checkout = (email: string, kind: 'ENROLMENT' | 'PRE_REGISTRATION') =>
      createCheckout(context, razorpay.gateway, input(email, kind));

    const capture = (
      order: Awaited<ReturnType<typeof checkout>>,
      providerPaymentId: string,
    ) =>
      applyPaymentEvent(context, {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: `evt_${providerPaymentId}`,
        eventType: 'payment.captured',
        providerPaymentId,
        providerOrderId: String(order.provider.orderId),
        amountPaise: Number(order.amount.amountPaise),
        currency: 'INR',
        payload: {},
      });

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

    const preRegistrationStatus = async (paymentId: string) =>
      String(
        (
          await db.get<{ status: string }>(
            `SELECT r.status FROM payments p
             JOIN pre_registrations r ON r.id = p.pre_registration_id
             WHERE p.id = $1`,
            [paymentId],
          )
        )?.status,
      );

    it('a second checkout never resets a pre-registration while a capture holds it', async () => {
      const email = `d7.hold.${suffix}@example.com`;
      const first = await checkout(email, 'PRE_REGISTRATION');
      const preId = String(
        (
          await db.get<{ pre_registration_id: string }>(
            'SELECT pre_registration_id FROM payments WHERE id = $1',
            [first.paymentId],
          )
        )?.pre_registration_id,
      );

      let release!: () => void;
      const hold = new Promise<void>(resolve => (release = resolve));
      let locked!: () => void;
      const isLocked = new Promise<void>(resolve => (locked = resolve));

      // The capture: takes the pre-registration lock (as lockSeatForCapture
      // does), and commits CONFIRMED only after the second checkout started
      const captureTx = transaction(db, async tx => {
        await tx.get(
          'SELECT status FROM pre_registrations WHERE id = $1 FOR UPDATE',
          [preId],
        );
        locked();
        await hold;
        await tx.query(
          `UPDATE pre_registrations SET status = 'CONFIRMED' WHERE id = $1`,
          [preId],
        );
      });
      await isLocked;

      let settled = false;
      const second = checkout(email, 'PRE_REGISTRATION').then(
        value => {
          settled = true;
          return { value };
        },
        error => {
          settled = true;
          return { error };
        },
      );
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(settled, false, 'the checkout waits for the capture');
      release();
      await captureTx;
      const outcome = await second;

      assert.ok(
        'error' in outcome &&
          outcome.error instanceof ApiError &&
          outcome.error.code === ERROR_CODE.checkoutUnavailable,
        'the checkout is refused, not served',
      );
      assert.equal(await preRegistrationStatus(first.paymentId), 'CONFIRMED');
    });

    const preRegistrationIdOf = async (paymentId: string) =>
      String(
        (
          await db.get<{ pre_registration_id: string }>(
            'SELECT pre_registration_id FROM payments WHERE id = $1',
            [paymentId],
          )
        )?.pre_registration_id,
      );

    // Proves the row lock itself. The row is already committed CONFIRMED, so
    // a checkout that read it without locking would be refused at once; one
    // that locks must wait for the other connection's lock, and only then
    // be refused. (The guarded update alone cannot show this: it also waits.)
    it('a checkout locks the pre-registration: it waits for another connection holding it, then is refused', async () => {
      const email = `d7.lock.${suffix}@example.com`;
      const first = await checkout(email, 'PRE_REGISTRATION');
      const preId = await preRegistrationIdOf(first.paymentId);
      await ownerDb.query(
        `UPDATE pre_registrations SET status = 'CONFIRMED' WHERE id = $1`,
        [preId],
      );

      let release!: () => void;
      const hold = new Promise<void>(resolve => (release = resolve));
      let locked!: () => void;
      const isLocked = new Promise<void>(resolve => (locked = resolve));
      const holder = transaction(db, async tx => {
        await tx.get(
          'SELECT 1 FROM pre_registrations WHERE id = $1 FOR UPDATE',
          [preId],
        );
        locked();
        await hold;
      });
      await isLocked;

      let settled = false;
      const second = checkout(email, 'PRE_REGISTRATION').then(
        value => {
          settled = true;
          return { value };
        },
        error => {
          settled = true;
          return { error };
        },
      );
      await new Promise(resolve => setTimeout(resolve, 500));
      const waited = !settled;
      // Always let go, so a failing assertion cannot leave the lock held
      release();
      await holder;
      assert.equal(waited, true, 'still waiting for the lock');
      const outcome = await second;
      assert.ok(
        'error' in outcome &&
          outcome.error instanceof ApiError &&
          outcome.error.code === ERROR_CODE.checkoutUnavailable,
      );
      assert.equal(await preRegistrationStatus(first.paymentId), 'CONFIRMED');
    });

    // The guarded update on its own: a capture committed CONFIRMED between
    // the checkout's read and its update must survive the update
    it('reopening a pre-registration never changes one that is CONFIRMED', async () => {
      const first = await checkout(
        `d7.guard.${suffix}@example.com`,
        'PRE_REGISTRATION',
      );
      const preId = await preRegistrationIdOf(first.paymentId);
      await ownerDb.query(
        `UPDATE pre_registrations SET status = 'CONFIRMED' WHERE id = $1`,
        [preId],
      );
      const changed = await transaction(db, tx =>
        reopenPreRegistrationForPayment(
          tx,
          preId,
          'PENDING_PAYMENT',
          START.toISOString(),
        ),
      );
      assert.equal(changed, false);
      assert.equal(await preRegistrationStatus(first.paymentId), 'CONFIRMED');
    });

    it('stays CONFIRMED however a checkout and the capture interleave', async () => {
      for (let round = 0; round < 6; round += 1) {
        const email = `d7.race.${round}.${suffix}@example.com`;
        const first = await checkout(email, 'PRE_REGISTRATION');
        const results = await Promise.allSettled([
          capture(first, `pay_d7_race_${suffix}_${round}`),
          checkout(email, 'PRE_REGISTRATION'),
        ]);
        assert.equal(results[0].status, 'fulfilled');
        assert.equal(
          await preRegistrationStatus(first.paymentId),
          'CONFIRMED',
          `round ${round}`,
        );
        if (results[1].status === 'rejected') {
          assert.equal(
            (results[1].reason as ApiError).code,
            ERROR_CODE.checkoutUnavailable,
          );
        }
      }
    });

    it('two staff revoking the same seat at once: one wins, the other is told it is resolved, and the seat is revoked once', async () => {
      const order = await checkout(
        `d2.double.${suffix}@example.com`,
        'ENROLMENT',
      );
      const providerPaymentId = `pay_d2_double_${suffix}`;
      await capture(order, providerPaymentId);
      const amountPaise = Number(order.amount.amountPaise);
      await applyPaymentEvent(context, {
        provider: 'RAZORPAY',
        source: EVENT_SOURCE.webhook,
        eventId: `evt_rfnd_${providerPaymentId}`,
        eventType: 'refund.processed',
        providerPaymentId,
        providerOrderId: null,
        amountPaise: null,
        currency: null,
        payload: { refund: { id: `rfnd_${providerPaymentId}` } },
        refund: {
          id: `rfnd_${providerPaymentId}`,
          paymentId: providerPaymentId,
          amountPaise,
          currency: 'INR',
          receipt: `rcpt_${providerPaymentId}`,
          status: 'processed',
        },
      });
      const exception = await db.get<{ id: string }>(
        `SELECT id FROM payment_exceptions
         WHERE payment_id = $1 AND kind = 'REFUNDED_AFTER_SEAT_CONFIRMED'`,
        [order.paymentId],
      );
      assert.ok(exception);

      const staff = await Promise.all(
        ['one', 'two'].map(async name => {
          const id = randomUUID();
          await ownerDb.query(
            `INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
             VALUES ($1, $2, NULL, 'FINANCE_ADMIN', $3, $3)`,
            [id, `finance.${name}.${suffix}@sridha.test`, START.toISOString()],
          );
          return { userId: id, role: 'FINANCE_ADMIN' };
        }),
      );
      const emails = { webOrigin: 'http://localhost:5173', financeEmails: [] };
      const results = await Promise.allSettled(
        staff.map(actor =>
          resolvePaymentException(
            db,
            exception.id,
            actor,
            { resolution: 'SEAT_REVOKED', note: 'Refund verified, revoking' },
            START,
            emails,
          ),
        ),
      );
      const won = results.filter(item => item.status === 'fulfilled');
      const lost = results.filter(item => item.status === 'rejected');
      assert.equal(won.length, 1);
      assert.equal(lost.length, 1);
      assert.equal(
        ((lost[0] as PromiseRejectedResult).reason as ApiError).code,
        ERROR_CODE.paymentExceptionNotOpen,
      );
      const seat = await db.get<{ status: string }>(
        `SELECT e.status FROM enrolments e JOIN payments p ON p.enrolment_id = e.id
         WHERE p.id = $1`,
        [order.paymentId],
      );
      assert.equal(seat?.status, 'CANCELLED');
      const audits = await db.get<{ n: string }>(
        `SELECT COUNT(*) AS n FROM finance_audit_log
         WHERE entity_id = $1 AND action = 'PAYMENT_EXCEPTION_RESOLVED'`,
        [exception.id],
      );
      assert.equal(Number(audits?.n), 1);
    });
  },
);
