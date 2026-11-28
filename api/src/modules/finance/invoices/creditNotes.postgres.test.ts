import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { seedCatalogue } from '../../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  transaction,
  type Database,
} from '../../../db/client.js';
import { MIGRATIONS } from '../../../db/migrations.js';
import { loadConfig } from '../../../config/env.js';
import {
  createInvoicedPayment,
  createTestRefund,
  recordTestApproval,
  TEST_LATER,
  TEST_PAID_AT,
} from '../../../test/invoicing.js';
import {
  asPostgresAdmin,
  postgresSuite,
  postgresUrl,
} from '../../../test/postgres.js';
import {
  CREDIT_NOTE_ERROR,
  CreditNoteError,
  issueCreditNote,
  reconcileMissingCreditNotes,
} from './creditNotes.service.js';
import {
  allocateCreditNoteNumber,
  findCreditNoteByRefundId,
} from './creditNotes.repository.js';
import { insertTaxConfigurationApproval } from './invoices.repository.js';
import {
  CURRENT_TAX_CONFIGURATION,
  getInvoicingActivation,
  lockApprovalsForChange,
} from './invoicing.activation.js';

// Concurrency, locking and upgrade behaviour of credit notes on a real
// PostgreSQL server (PGlite runs one statement at a time). Needs
// TEST_DATABASE_URL; creates and drops its own databases.
describe(
  'Credit notes on real PostgreSQL',
  postgresSuite('creditNotes.postgres'),
  () => {
    const suffix = randomBytes(6).toString('hex');
    const databaseName = `sridha_cn_test_${suffix}`;
    const upgradeName = `sridha_cn_up_${suffix}`;
    const local = { mode: 'disable' as const, ca: null };
    let db: Database;
    const config = loadConfig({ NODE_ENV: 'test', INVOICING_ENABLED: 'true' });
    const context = () => ({ db, config, now: () => TEST_LATER });

    const approval = async () => {
      const activation = await getInvoicingActivation(db, config, TEST_LATER);
      assert.ok(activation.active);
      return activation.approval;
    };

    const notes = (invoiceId: string) =>
      db.all<Record<string, string | number>>(
        `SELECT * FROM credit_notes WHERE invoice_id = $1
         ORDER BY fiscal_year, sequence_number`,
        [invoiceId],
      );
    const total = (rows: Array<Record<string, string | number>>, key: string) =>
      rows.reduce((sum, row) => sum + Number(row[key]), 0);

    before(async () => {
      await asPostgresAdmin(`CREATE DATABASE ${databaseName}`);
      db = await openDatabase(postgresUrl(databaseName), 20, local);
      await runMigrations(db);
      await seedCatalogue(db);
      await recordTestApproval(db);
    });

    after(async () => {
      await db?.close();
      await asPostgresAdmin(
        `DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`,
      );
      await asPostgresAdmin(
        `DROP DATABASE IF EXISTS ${upgradeName} WITH (FORCE)`,
      );
    });

    it('gives exactly one credit note when one refund is issued from many connections at once', async () => {
      const { payment, invoice, snapshot } = await createInvoicedPayment(
        db,
        config,
        { at: TEST_PAID_AT },
      );
      const refundId = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: Math.floor(snapshot.totalAmountPaise / 3),
      });
      const current = await approval();

      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          issueCreditNote(context(), current, refundId),
        ),
      );
      assert.ok(results.every(result => result.status === 'fulfilled'));
      const created = results.filter(
        result => result.status === 'fulfilled' && result.value.created,
      );
      assert.equal(created.length, 1);
      assert.equal((await notes(invoice.id)).length, 1);
      assert.ok(await findCreditNoteByRefundId(db, refundId));
    });

    it('numbers several refunds of one invoice uniquely and consecutively, keeps the cap and ends exactly on the invoice', async () => {
      const { payment, invoice, snapshot } = await createInvoicedPayment(
        db,
        config,
        { at: TEST_PAID_AT, billing: { state: 'Rajasthan' } },
      );
      const T = snapshot.totalAmountPaise;
      // Eight refunds that add up to the invoice exactly, odd sizes included
      const sizes = [
        1,
        7,
        1,
        2,
        Math.floor(T / 10),
        Math.floor(T / 5),
        Math.floor(T / 3),
        0,
      ];
      sizes[7] = T - sizes.slice(0, 7).reduce((sum, size) => sum + size, 0);
      assert.ok(sizes[7] > 0);
      const refundIds: string[] = [];
      for (const size of sizes) {
        refundIds.push(
          await createTestRefund(db, {
            paymentId: payment.paymentId,
            amountPaise: size,
          }),
        );
      }
      const before = Number(
        (
          await db.get<{ n: string }>(
            `SELECT COALESCE(MAX(current_sequence), 0) AS n FROM credit_note_sequences`,
          )
        )?.n,
      );
      const current = await approval();

      const results = await Promise.allSettled(
        refundIds.map(refundId =>
          issueCreditNote(context(), current, refundId),
        ),
      );
      assert.deepEqual(
        results.filter(result => result.status === 'rejected'),
        [],
      );

      const rows = await notes(invoice.id);
      assert.equal(rows.length, 8);
      assert.deepEqual(
        rows.map(row => Number(row.sequence_number)),
        Array.from({ length: 8 }, (_, i) => before + i + 1),
      );
      assert.equal(new Set(rows.map(row => row.credit_note_number)).size, 8);
      assert.equal(total(rows, 'total_amount_paise'), T);
      assert.equal(
        total(rows, 'taxable_amount_paise'),
        snapshot.taxableAmountPaise,
      );
      assert.equal(total(rows, 'cgst_paise'), snapshot.cgstPaise);
      assert.equal(total(rows, 'sgst_paise'), snapshot.sgstPaise);
      assert.equal(total(rows, 'igst_paise'), snapshot.igstPaise);
      for (const row of rows) {
        assert.equal(
          Number(row.taxable_amount_paise) + Number(row.total_gst_paise),
          Number(row.total_amount_paise),
        );
      }
    });

    it('lets only one of two concurrent hand-written credits that together pass a tax component commit', async () => {
      const { payment, invoice, snapshot } = await createInvoicedPayment(
        db,
        config,
        { at: TEST_PAID_AT, billing: { state: 'Rajasthan' } },
      );
      // Each claims 55% of the invoice's CGST and nothing else: fine alone,
      // 110% together. Only the CGST limit can refuse the second.
      const part = Math.ceil(snapshot.cgstPaise * 0.55);
      const a = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: part,
      });
      const b = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: part,
      });
      const raw = (refundId: string) =>
        transaction(db, async tx => {
          const seq = await allocateCreditNoteNumber(tx, TEST_LATER);
          await tx.query(
            `INSERT INTO credit_notes (id, credit_note_number, invoice_id, payment_id,
               refund_id, fiscal_year, sequence_number, issued_at, taxable_amount_paise,
               cgst_paise, sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
               cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
               calculation_version, rounding_policy, reason, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, 0, 0, $9, $9,
               $10, $11, $12, 'v1', 'X', 'REFUND_PROCESSED', $8)`,
            [
              randomUUID(),
              seq.creditNoteNumber,
              invoice.id,
              payment.paymentId,
              refundId,
              seq.fiscalYear,
              seq.sequenceNumber,
              TEST_LATER.toISOString(),
              part,
              snapshot.cgstRateBasisPoints,
              snapshot.sgstRateBasisPoints,
              snapshot.igstRateBasisPoints,
            ],
          );
        });
      const results = await Promise.allSettled([raw(a), raw(b)]);
      assert.equal(
        results.filter(result => result.status === 'fulfilled').length,
        1,
      );
      const rejected = results.find(result => result.status === 'rejected');
      assert.match(
        String((rejected as PromiseRejectedResult).reason),
        /exceeds the invoice amount/,
      );
      assert.equal((await notes(invoice.id)).length, 1);
    });

    it('credits two refunds that together fill the invoice, issued from many connections, without a deadlock or overshoot', async () => {
      const { payment, invoice, snapshot } = await createInvoicedPayment(
        db,
        config,
        { at: TEST_PAID_AT },
      );
      const T = snapshot.totalAmountPaise;
      const big = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: T - 10,
      });
      const small = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: 10,
      });
      const current = await approval();
      const results = await Promise.allSettled(
        [big, small, big, small, big, small].map(refundId =>
          issueCreditNote(context(), current, refundId),
        ),
      );
      assert.ok(results.every(result => result.status === 'fulfilled'));
      const rows = await notes(invoice.id);
      assert.equal(rows.length, 2);
      assert.equal(total(rows, 'total_amount_paise'), T);
      assert.equal(total(rows, 'total_gst_paise'), snapshot.totalGstPaise);
    });

    it('rolls a failed issuance back completely, leaving no gap in the numbering', async () => {
      const { payment } = await createInvoicedPayment(db, config, {
        at: TEST_PAID_AT,
      });
      const refundId = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: 500,
      });
      const last = async () =>
        Number(
          (
            await db.get<{ n: string }>(
              `SELECT COALESCE(MAX(current_sequence), 0) AS n FROM credit_note_sequences`,
            )
          )?.n,
        );
      const before = await last();
      await db.exec(`
        CREATE FUNCTION fail_audit_insert() RETURNS TRIGGER AS $$
        BEGIN
          IF NEW.action = 'CREDIT_NOTE_ISSUED' THEN
            RAISE EXCEPTION 'injected audit failure';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER inject_audit_failure BEFORE INSERT ON finance_audit_log
        FOR EACH ROW EXECUTE FUNCTION fail_audit_insert();
      `);
      try {
        const run = await reconcileMissingCreditNotes(context());
        assert.equal(run.failed >= 1, true);
        assert.equal(await findCreditNoteByRefundId(db, refundId), null);
        assert.equal(await last(), before);
      } finally {
        await db.exec(`
          DROP TRIGGER inject_audit_failure ON finance_audit_log;
          DROP FUNCTION fail_audit_insert();
        `);
      }
      await reconcileMissingCreditNotes({
        ...context(),
        now: () => new Date(TEST_LATER.getTime() + 61 * 60 * 1000),
      });
      const note = await findCreditNoteByRefundId(db, refundId);
      assert.ok(note);
      // Other refunds still waiting from earlier tests are credited in the
      // same run; the numbers are contiguous whatever the order
      assert.ok(note.sequenceNumber > before);
      const numbered = await db.get<{ n: string; max: string }>(
        `SELECT COUNT(*) AS n, MAX(sequence_number) AS max FROM credit_notes
         WHERE fiscal_year = $1`,
        [note.fiscalYear],
      );
      assert.equal(Number(numbered?.n), Number(numbered?.max));
    });

    it('waits for a tax approval being recorded and then refuses, without a deadlock', async () => {
      const { payment } = await createInvoicedPayment(db, config, {
        at: TEST_PAID_AT,
      });
      const refundId = await createTestRefund(db, {
        paymentId: payment.paymentId,
        amountPaise: 400,
      });
      const current = await approval();

      let release!: () => void;
      const held = new Promise<void>(resolve => (release = resolve));
      const recording = transaction(db, async tx => {
        await lockApprovalsForChange(tx);
        await insertTaxConfigurationApproval(tx, {
          id: randomUUID(),
          status: 'REVOKED',
          ...CURRENT_TAX_CONFIGURATION,
          effectiveFrom: TEST_LATER.toISOString(),
          approvedBy: 'Test fixture CA',
          approvalReference: 'TEST-REVOKE',
          recordedBy: 'admin@sridha.test',
          recordedAt: TEST_LATER.toISOString(),
        });
        await held;
      });
      await new Promise(resolve => setTimeout(resolve, 100));
      const issuing = issueCreditNote(context(), current, refundId).then(
        () => 'issued',
        (error: unknown) => error,
      );
      await new Promise(resolve => setTimeout(resolve, 300));
      release();
      await recording;

      const outcome = await issuing;
      assert.ok(
        outcome instanceof CreditNoteError &&
          outcome.reason === CREDIT_NOTE_ERROR.approvalChanged,
        `expected APPROVAL_CHANGED, got ${String(outcome)}`,
      );
      assert.equal(await findCreditNoteByRefundId(db, refundId), null);

      // Approved again: the refund that waited is credited
      await recordTestApproval(db);
      const run = await reconcileMissingCreditNotes(context());
      assert.ok(run.processed >= 1);
      assert.ok(await findCreditNoteByRefundId(db, refundId));
    });

    it('upgrades a populated 035 database: every existing row stays, credit notes are guarded', async () => {
      await asPostgresAdmin(`CREATE DATABASE ${upgradeName}`);
      const up = await openDatabase(postgresUrl(upgradeName), 4, local);
      try {
        await up.exec(
          'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL)',
        );
        const position = MIGRATIONS.findIndex(
          item => item.id === '036_credit_notes',
        );
        assert.ok(position > 0);
        for (const migration of MIGRATIONS.slice(0, position)) {
          await up.transaction(async tx => {
            await tx.exec(migration.sql);
            await tx.query(
              'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, now())',
              [migration.id],
            );
          });
        }
        await seedCatalogue(up);
        await up.query(
          `INSERT INTO users (id, email, role, created_at, updated_at)
           VALUES ('u-up', 'up@example.com', 'STUDENT', now(), now())`,
        );
        await up.query(
          `INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
           VALUES ('pre-up', 'u-up', 'topic_accounts_gst_class_11', 'CONFIRMED', now(), now())`,
        );
        await up.query(
          `INSERT INTO payments (id, user_id, pre_registration_id, amount_paise, currency,
             provider, provider_order_id, provider_payment_id, status, billing_name,
             billing_email, billing_mobile, paid_at, created_at, updated_at)
           VALUES ('p-up', 'u-up', 'pre-up', 11800, 'INR', 'RAZORPAY', 'ord-up', 'pay-up',
             'PAID', 'Up', 'up@example.com', '+91 98765 43210', now(), now(), now())`,
        );
        await up.query(
          `INSERT INTO payment_refunds (id, payment_id, provider, provider_refund_id,
             amount_paise, currency, status, source, created_at, updated_at, processed_at)
           VALUES ('rf-up', 'p-up', 'RAZORPAY', 'rfnd_up', 1000, 'INR', 'PROCESSED',
             'FINANCE_ADMIN', now(), now(), now())`,
        );

        await runMigrations(up);

        const refund = await up.get<{ status: string }>(
          `SELECT status FROM payment_refunds WHERE id = 'rf-up'`,
        );
        assert.equal(refund?.status, 'PROCESSED');
        const present = await up.all<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables
           WHERE table_name IN ('credit_notes', 'credit_note_sequences', 'credit_note_issuance_attempts')
           ORDER BY table_name`,
        );
        assert.equal(present.length, 3);
        // A payment with a refund but no invoice cannot be credited
        await assert.rejects(
          up.query(
            `INSERT INTO credit_notes (id, credit_note_number, invoice_id, payment_id, refund_id,
               fiscal_year, sequence_number, issued_at, taxable_amount_paise, cgst_paise,
               sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
               cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
               calculation_version, rounding_policy, reason, created_at)
             VALUES ('cn-up', 'CN/26-27/000001', 'nope', 'p-up', 'rf-up', '26-27', 1, now(),
               1000, 0, 0, 0, 0, 1000, 0, 0, 0, 'v1', 'X', 'REFUND_PROCESSED', now())`,
          ),
        );
      } finally {
        await up.close();
      }
    });
  },
);
