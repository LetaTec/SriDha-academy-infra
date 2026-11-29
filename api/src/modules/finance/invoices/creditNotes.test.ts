import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { transaction } from '../../../db/client.js';
import {
  countRows,
  createInvoicedPayment,
  createTestRefund,
  createQuotedPayment,
  captureQuotedPayment,
  recordTestApproval,
  setTestRefundStatus,
  TEST_LATER,
  TEST_PAID_AT,
} from '../../../test/invoicing.js';
import {
  startTestServer,
  TEST_SUPER_ADMIN_EMAIL,
} from '../../../test/testServer.js';
import { markRefundRequiresReview } from '../../payments/payments.repository.js';
import { AUDIT_ACTION } from '../audit.service.js';
import { calculateCreditNoteTax } from '../gst/gst.creditNote.js';
import {
  CREDIT_NOTE_FISCAL_YEAR_BASIS,
  CREDIT_NOTE_SKIPPED,
  creditNoteFiscalYearDate,
  issueCreditNote,
  listCreditNoteDiscrepancies,
  reconcileMissingCreditNotes,
} from './creditNotes.service.js';
import { findCreditNoteByRefundId } from './creditNotes.repository.js';
import { deriveIndianFiscalYear } from './invoices.repository.js';
import {
  getInvoicingActivation,
  INVOICING_INACTIVE_REASON,
} from './invoicing.activation.js';
import { insertTaxConfigurationApproval } from './invoices.repository.js';
import { CURRENT_TAX_CONFIGURATION } from './invoicing.activation.js';

type TestServer = Awaited<ReturnType<typeof startTestServer>>;

const FY = deriveIndianFiscalYear(TEST_LATER);

const contextOf = (server: TestServer, at: Date = TEST_LATER) => ({
  db: server.db,
  config: server.config,
  now: () => at,
});

const activeApproval = async (server: TestServer) => {
  const activation = await getInvoicingActivation(
    server.db,
    server.config,
    TEST_LATER,
  );
  assert.ok(activation.active, 'invoicing is active');
  return activation.approval;
};

const issue = async (server: TestServer, refundId: string) =>
  issueCreditNote(contextOf(server), await activeApproval(server), refundId);

const notesOf = (server: TestServer, invoiceId: string) =>
  server.db.all<Record<string, string | number>>(
    `SELECT * FROM credit_notes WHERE invoice_id = $1
     ORDER BY fiscal_year, sequence_number`,
    [invoiceId],
  );

const sumOf = (rows: Array<Record<string, string | number>>, key: string) =>
  rows.reduce((sum, row) => sum + Number(row[key]), 0);

describe('Credit notes for processed refunds', () => {
  let server: TestServer;

  before(async () => {
    server = await startTestServer({ invoicingEnabled: true });
    await recordTestApproval(server.db);
  });
  after(async () => {
    await server.close();
  });

  const invoiced = (billing?: 'Rajasthan') =>
    createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
      billing: billing ? { state: billing } : undefined,
    });

  it('credits a full refund as exactly the invoice, with a CN number and an audit row', async () => {
    const { payment, invoice, snapshot } = await invoiced();
    const refundId = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: snapshot.totalAmountPaise,
    });

    const result = await issue(server, refundId);
    assert.equal(result.created, true);
    assert.ok(result.creditNote);
    const note = result.creditNote;
    assert.match(note.creditNoteNumber, /^CN\/\d{2}-\d{2}\/\d{6}$/);
    assert.equal(note.creditNoteNumber.length, 15);
    assert.equal(note.fiscalYear, FY);
    assert.equal(note.status, 'ISSUED');
    assert.equal(note.invoiceId, invoice.id);
    assert.equal(note.refundId, refundId);
    assert.equal(note.taxableAmountPaise, snapshot.taxableAmountPaise);
    assert.equal(note.cgstPaise, snapshot.cgstPaise);
    assert.equal(note.sgstPaise, snapshot.sgstPaise);
    assert.equal(note.igstPaise, snapshot.igstPaise);
    assert.equal(note.totalGstPaise, snapshot.totalGstPaise);
    assert.equal(note.totalAmountPaise, snapshot.totalAmountPaise);
    assert.equal(note.cgstRateBasisPoints, snapshot.cgstRateBasisPoints);
    assert.equal(note.reason, 'REFUND_PROCESSED');
    assert.equal(
      note.roundingPolicy,
      'PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING',
    );

    const audit = await server.db.all<{
      entity_id: string;
      details: Record<string, unknown>;
    }>(
      `SELECT entity_id, details FROM finance_audit_log WHERE action = $1 AND entity_id = $2`,
      [AUDIT_ACTION.creditNoteIssued, note.id],
    );
    assert.equal(audit.length, 1);
    assert.equal(audit[0].details.creditNoteNumber, note.creditNoteNumber);
    assert.equal(audit[0].details.refundId, refundId);
    assert.equal(audit[0].details.invoiceId, invoice.id);
    assert.equal(audit[0].details.totalAmountPaise, snapshot.totalAmountPaise);
  });

  it('credits partial refunds proportionally and the final one as the exact remainder (intra-state)', async () => {
    const { payment, invoice, snapshot } = await invoiced('Rajasthan');
    assert.equal(snapshot.supplyType, 'INTRA_STATE');
    const total = snapshot.totalAmountPaise;
    const partials = [Math.floor(total / 7), 1, Math.floor(total / 3)];
    let credited = 0;
    for (const amount of partials) {
      const refundId = await createTestRefund(server.db, {
        paymentId: payment.paymentId,
        amountPaise: amount,
      });
      const { creditNote } = await issue(server, refundId);
      assert.equal(creditNote?.totalAmountPaise, amount);
      assert.equal(
        creditNote!.taxableAmountPaise + creditNote!.totalGstPaise,
        amount,
      );
      assert.equal(
        creditNote!.cgstPaise + creditNote!.sgstPaise + creditNote!.igstPaise,
        creditNote!.totalGstPaise,
      );
      credited += amount;
    }
    const rows = await notesOf(server, invoice.id);
    assert.equal(rows.length, 3);
    assert.equal(sumOf(rows, 'total_amount_paise'), credited);
    // GST credited is the invoice's GST in proportion, within a paisa
    const expectedGst = (credited * snapshot.totalGstPaise) / total;
    assert.ok(Math.abs(sumOf(rows, 'total_gst_paise') - expectedGst) <= 1);

    const finalRefund = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: total - credited,
    });
    await issue(server, finalRefund);
    const all = await notesOf(server, invoice.id);
    assert.equal(
      sumOf(all, 'taxable_amount_paise'),
      snapshot.taxableAmountPaise,
    );
    assert.equal(sumOf(all, 'cgst_paise'), snapshot.cgstPaise);
    assert.equal(sumOf(all, 'sgst_paise'), snapshot.sgstPaise);
    assert.equal(sumOf(all, 'igst_paise'), snapshot.igstPaise);
    assert.equal(sumOf(all, 'total_gst_paise'), snapshot.totalGstPaise);
    assert.equal(sumOf(all, 'total_amount_paise'), total);
    assert.equal(
      new Set(all.map(row => row.credit_note_number)).size,
      all.length,
    );
  });

  it('issues nothing for PENDING, REQUIRES_REVIEW or FAILED refunds, and issues once they become PROCESSED', async () => {
    const { payment, invoice } = await invoiced();
    const pending = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 1000,
      status: 'PENDING',
    });
    const review = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 1100,
      status: 'PENDING',
    });
    await markRefundRequiresReview(
      server.db,
      { id: review, reason: 'Not listed' },
      TEST_LATER.toISOString(),
    );
    const failed = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 1200,
      status: 'FAILED',
    });

    for (const refundId of [pending, review, failed]) {
      const result = await issue(server, refundId);
      assert.equal(result.created, false);
      assert.equal(result.creditNote, null);
      assert.equal(result.skipped, CREDIT_NOTE_SKIPPED.refundNotProcessed);
    }
    const run = await reconcileMissingCreditNotes(contextOf(server));
    assert.equal(run.processed, 0);
    // The job never even tries a refund that is not PROCESSED
    assert.equal(run.skipped, 0);
    assert.equal(run.failed, 0);
    assert.equal((await notesOf(server, invoice.id)).length, 0);

    // Razorpay confirms the pending one; a recorded failure is overridden
    await setTestRefundStatus(server.db, pending, 'PROCESSED');
    await setTestRefundStatus(server.db, failed, 'PROCESSED');
    const after = await reconcileMissingCreditNotes(contextOf(server));
    assert.equal(after.processed, 2);
    const rows = await notesOf(server, invoice.id);
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map(row => Number(row.total_amount_paise)).sort(),
      [1000, 1200],
    );
    assert.equal(await findCreditNoteByRefundId(server.db, review), null);
  });

  it('gives one credit note per refund however often it is issued, and consecutive numbers for several refunds', async () => {
    const { payment, invoice } = await invoiced();
    const a = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 500,
    });
    const b = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 700,
    });

    const first = await issue(server, a);
    const again = await issue(server, a);
    assert.equal(first.created, true);
    assert.equal(again.created, false);
    assert.equal(again.creditNote?.id, first.creditNote?.id);

    const [run1, run2] = [
      await reconcileMissingCreditNotes(contextOf(server)),
      await reconcileMissingCreditNotes(contextOf(server)),
    ];
    assert.equal(run1.processed, 1);
    assert.equal(run2.processed, 0);

    const rows = await notesOf(server, invoice.id);
    assert.equal(rows.length, 2);
    assert.equal(
      Number(rows[1].sequence_number),
      Number(rows[0].sequence_number) + 1,
    );
    assert.equal(rows[1].refund_id, b);
    assert.equal(
      await countRows(server.db, 'credit_note_issuance_attempts'),
      0,
    );
  });

  it('never issues for a payment refunded before it was invoiced, which stays un-invoiced', async () => {
    const payment = await createQuotedPayment(server.db, { at: TEST_PAID_AT });
    await captureQuotedPayment(server.db, payment, TEST_PAID_AT);
    const refundId = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: payment.amountPaise,
    });

    const result = await issue(server, refundId);
    assert.equal(result.skipped, CREDIT_NOTE_SKIPPED.noInvoice);
    assert.equal(result.creditNote, null);

    const before = await countRows(server.db, 'credit_notes');
    await reconcileMissingCreditNotes(contextOf(server));
    await reconcileMissingInvoicesQuiet();
    assert.equal(await countRows(server.db, 'credit_notes'), before);
    const invoice = await server.db.get(
      'SELECT id FROM invoices WHERE payment_id = $1',
      [payment.paymentId],
    );
    assert.equal(invoice, null);
  });

  const reconcileMissingInvoicesQuiet = async () => {
    const { reconcileMissingInvoices } = await import('./invoices.service.js');
    await reconcileMissingInvoices(contextOf(server));
  };

  it('uses the issue date or the refund date for the fiscal year, switching at midnight IST on 1 April', () => {
    assert.equal(CREDIT_NOTE_FISCAL_YEAR_BASIS, 'ISSUE_DATE');
    const refundAt = new Date('2027-03-31T18:29:59.999Z'); // 31 March, India
    const issuedAt = new Date('2027-03-31T18:30:00.000Z'); // 1 April, India
    assert.equal(
      deriveIndianFiscalYear(
        creditNoteFiscalYearDate('ISSUE_DATE', { now: issuedAt, refundAt }),
      ),
      '27-28',
    );
    assert.equal(
      deriveIndianFiscalYear(
        creditNoteFiscalYearDate('REFUND_DATE', { now: issuedAt, refundAt }),
      ),
      '26-27',
    );
    assert.equal(
      deriveIndianFiscalYear(
        creditNoteFiscalYearDate('REFUND_DATE', {
          now: issuedAt,
          refundAt: issuedAt,
        }),
      ),
      '27-28',
    );
    // A refund with no processed time falls back to the issue date
    assert.equal(
      creditNoteFiscalYearDate('REFUND_DATE', {
        now: issuedAt,
        refundAt: null,
      }).getTime(),
      issuedAt.getTime(),
    );
  });

  it('numbers by the issue date by default and by the refund date when that basis is chosen', async () => {
    const { payment } = await invoiced();
    const refundedAt = new Date('2027-03-31T18:29:00Z'); // 31 March, India
    const issuedAt = new Date('2027-04-01T06:00:00Z'); // 1 April, India
    const byIssue = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 300,
      at: refundedAt,
    });
    const byRefund = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 310,
      at: refundedAt,
    });
    const approval = await activeApproval(server);

    const issueBasis = await issueCreditNote(
      contextOf(server, issuedAt),
      approval,
      byIssue,
    );
    assert.equal(issueBasis.creditNote?.fiscalYear, '27-28');
    assert.match(issueBasis.creditNote!.creditNoteNumber, /^CN\/27-28\/\d{6}$/);

    const refundBasis = await issueCreditNote(
      contextOf(server, issuedAt),
      approval,
      byRefund,
      { fiscalYearBasis: 'REFUND_DATE' },
    );
    assert.equal(refundBasis.creditNote?.fiscalYear, '26-27');
    assert.match(
      refundBasis.creditNote!.creditNoteNumber,
      /^CN\/26-27\/\d{6}$/,
    );
  });

  it('does nothing, and loses nothing, while invoicing is inactive', async () => {
    const off = await startTestServer({ invoicingEnabled: false });
    try {
      await recordTestApproval(off.db);
      // Issue an invoice while the switch is "on" for the fixture only
      const { payment } = await createInvoicedPayment(
        off.db,
        { invoicingEnabled: true },
        { at: TEST_PAID_AT },
      );
      const refundId = await createTestRefund(off.db, {
        paymentId: payment.paymentId,
        amountPaise: 900,
      });

      const run = await reconcileMissingCreditNotes(contextOf(off));
      assert.equal(run.active, false);
      assert.equal(run.inactiveReason, INVOICING_INACTIVE_REASON.disabled);
      assert.equal(run.processed, 0);
      assert.equal(await countRows(off.db, 'credit_notes'), 0);

      // Switch on: the refund that waited is credited
      const on = {
        db: off.db,
        config: { ...off.config, invoicingEnabled: true },
        now: () => TEST_LATER,
      };
      const after = await reconcileMissingCreditNotes(on);
      assert.equal(after.active, true);
      assert.equal(after.processed, 1);
      assert.ok(await findCreditNoteByRefundId(off.db, refundId));
    } finally {
      await off.close();
    }
  });

  it('does nothing while no approval is recorded or after it is revoked, and catches up afterwards', async () => {
    const other = await startTestServer({ invoicingEnabled: true });
    try {
      await recordTestApproval(other.db);
      const { payment } = await createInvoicedPayment(other.db, other.config, {
        at: TEST_PAID_AT,
      });
      const refundId = await createTestRefund(other.db, {
        paymentId: payment.paymentId,
        amountPaise: 800,
      });

      // Revoke (newest record wins)
      await insertTaxConfigurationApproval(other.db, {
        id: randomUUID(),
        status: 'REVOKED',
        ...CURRENT_TAX_CONFIGURATION,
        effectiveFrom: new Date(TEST_PAID_AT.getTime() - 30_000).toISOString(),
        approvedBy: 'Test fixture CA',
        approvalReference: 'REVOKE',
        recordedBy: 'admin@sridha.test',
        recordedAt: new Date(TEST_PAID_AT.getTime() - 60_000).toISOString(),
      });
      const revoked = await reconcileMissingCreditNotes(contextOf(other));
      assert.equal(revoked.active, false);
      assert.equal(revoked.inactiveReason, INVOICING_INACTIVE_REASON.revoked);
      assert.equal(await countRows(other.db, 'credit_notes'), 0);

      await recordTestApproval(other.db);
      const caught = await reconcileMissingCreditNotes(contextOf(other));
      assert.equal(caught.processed, 1);
      assert.ok(await findCreditNoteByRefundId(other.db, refundId));
    } finally {
      await other.close();
    }
  });

  it('records a failed issuance with a backoff, retries after it and clears it on success', async () => {
    const { payment } = await invoiced();
    const refundId = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 650,
    });
    await server.db.exec(`
      CREATE FUNCTION fail_credit_note_insert() RETURNS TRIGGER AS $$
      BEGIN RAISE EXCEPTION 'injected credit note failure'; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER inject_credit_note_failure BEFORE INSERT ON credit_notes
      FOR EACH ROW EXECUTE FUNCTION fail_credit_note_insert();
    `);
    try {
      const failed = await reconcileMissingCreditNotes(contextOf(server));
      assert.equal(failed.failed, 1);
      assert.equal(failed.processed, 0);
      const attempt = await server.db.get<{ attempts: number }>(
        'SELECT attempts FROM credit_note_issuance_attempts WHERE refund_id = $1',
        [refundId],
      );
      assert.equal(Number(attempt?.attempts), 1);

      // Within the backoff nothing is retried
      const waiting = await reconcileMissingCreditNotes(contextOf(server));
      assert.equal(waiting.failed, 0);
      assert.equal(waiting.deferred, 1);
    } finally {
      await server.db.exec(`
        DROP TRIGGER inject_credit_note_failure ON credit_notes;
        DROP FUNCTION fail_credit_note_insert();
      `);
    }
    const later = await reconcileMissingCreditNotes(
      contextOf(server, new Date(TEST_LATER.getTime() + 61 * 60 * 1000)),
    );
    assert.equal(later.processed, 1);
    assert.equal(
      await server.db.get(
        'SELECT 1 FROM credit_note_issuance_attempts WHERE refund_id = $1',
        [refundId],
      ),
      null,
    );
  });

  it('keeps credit notes unchanged when a later approval is recorded', async () => {
    const { payment } = await invoiced();
    const refundId = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: 1234,
    });
    const { creditNote } = await issue(server, refundId);
    const before = await server.db.get(
      'SELECT * FROM credit_notes WHERE id = $1',
      [creditNote!.id],
    );
    await recordTestApproval(server.db);
    await recordTestApproval(server.db, { status: 'REVOKED' }).catch(
      () => undefined,
    );
    const after = await server.db.get(
      'SELECT * FROM credit_notes WHERE id = $1',
      [creditNote!.id],
    );
    assert.deepEqual(after, before);
  });
});

describe('Credit notes are guarded by the database itself', () => {
  let server: TestServer;
  let invoiceId: string;
  let paymentId: string;
  let snapshot: Awaited<ReturnType<typeof createInvoicedPayment>>['snapshot'];

  before(async () => {
    server = await startTestServer({ invoicingEnabled: true });
    await recordTestApproval(server.db);
    const made = await createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
    });
    invoiceId = made.invoice.id;
    paymentId = made.payment.paymentId;
    snapshot = made.snapshot;
  });
  after(async () => {
    await server.close();
  });

  // A hand-written insert (what a faulty code path or a person with
  // database access could attempt), with the number allocated as the code
  // does; any field can be overridden
  const rawInsert = (
    refundId: string,
    overrides: Record<string, unknown> = {},
  ) =>
    transaction(server.db, async tx => {
      const refund = await tx.get<{ amount_paise: number }>(
        'SELECT amount_paise FROM payment_refunds WHERE id = $1',
        [refundId],
      );
      const credited = await tx.get<Record<string, string>>(
        `SELECT COALESCE(SUM(taxable_amount_paise), 0) AS taxable,
                COALESCE(SUM(cgst_paise), 0) AS cgst,
                COALESCE(SUM(sgst_paise), 0) AS sgst,
                COALESCE(SUM(igst_paise), 0) AS igst,
                COALESCE(SUM(total_gst_paise), 0) AS gst,
                COALESCE(SUM(total_amount_paise), 0) AS total
         FROM credit_notes WHERE invoice_id = $1`,
        [invoiceId],
      );
      const tax = calculateCreditNoteTax({
        snapshot,
        creditedSoFar: {
          taxableAmountPaise: Number(credited!.taxable),
          cgstPaise: Number(credited!.cgst),
          sgstPaise: Number(credited!.sgst),
          igstPaise: Number(credited!.igst),
          totalGstPaise: Number(credited!.gst),
          totalAmountPaise: Number(credited!.total),
        },
        refundAmountPaise: Number(refund!.amount_paise),
      });
      const sequence = await tx.get<{ current_sequence: number }>(
        `INSERT INTO credit_note_sequences (fiscal_year, current_sequence)
         VALUES ($1, 1)
         ON CONFLICT (fiscal_year)
         DO UPDATE SET current_sequence = credit_note_sequences.current_sequence + 1
         RETURNING current_sequence`,
        [FY],
      );
      const n = Number(sequence!.current_sequence);
      const row: Record<string, unknown> = {
        id: randomUUID(),
        credit_note_number: `CN/${FY}/${String(n).padStart(6, '0')}`,
        invoice_id: invoiceId,
        payment_id: paymentId,
        refund_id: refundId,
        fiscal_year: FY,
        sequence_number: n,
        issued_at: TEST_LATER.toISOString(),
        taxable_amount_paise: tax.taxableAmountPaise,
        cgst_paise: tax.cgstPaise,
        sgst_paise: tax.sgstPaise,
        igst_paise: tax.igstPaise,
        total_gst_paise: tax.totalGstPaise,
        total_amount_paise: tax.totalAmountPaise,
        cgst_rate_basis_points: snapshot.cgstRateBasisPoints,
        sgst_rate_basis_points: snapshot.sgstRateBasisPoints,
        igst_rate_basis_points: snapshot.igstRateBasisPoints,
        calculation_version: 'v1',
        rounding_policy: 'PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING',
        reason: 'REFUND_PROCESSED',
        created_at: TEST_LATER.toISOString(),
        ...overrides,
      };
      const columns = Object.keys(row);
      await tx.query(
        `INSERT INTO credit_notes (${columns.join(', ')})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        columns.map(column => row[column]),
      );
      return row;
    });

  it('accepts a correct hand-written insert (so the refusals below are the guards, not the harness)', async () => {
    const refundId = await createTestRefund(server.db, {
      paymentId,
      amountPaise: 1000,
    });
    const row = await rawInsert(refundId);
    assert.ok(await findCreditNoteByRefundId(server.db, refundId));
    assert.equal(row.total_amount_paise, 1000);
  });

  it('refuses to change, delete or truncate a credit note', async () => {
    await assert.rejects(
      server.db.query(`UPDATE credit_notes SET reason = 'EDITED'`),
      /immutable/,
    );
    await assert.rejects(
      server.db.query('DELETE FROM credit_notes'),
      /immutable/,
    );
    // document_files (037) references credit_notes, so PostgreSQL refuses a
    // lone TRUNCATE before the trigger runs; both together reach the trigger
    await assert.rejects(
      server.db.query('TRUNCATE credit_notes'),
      /cannot be truncated|referenced in a foreign key/,
    );
    await assert.rejects(
      server.db.query('TRUNCATE credit_notes, document_files'),
      /cannot be truncated/,
    );
    await assert.rejects(
      server.db.query('TRUNCATE credit_note_sequences'),
      /cannot be truncated/,
    );
    await assert.rejects(
      server.db.query(`UPDATE credit_note_sequences SET current_sequence = 99`),
      /can only advance by one/,
    );
    await assert.rejects(
      server.db.query('DELETE FROM credit_note_sequences'),
      /cannot be deleted/,
    );
  });

  it('refuses a second credit note for the same refund', async () => {
    const refundId = await createTestRefund(server.db, {
      paymentId,
      amountPaise: 400,
    });
    await rawInsert(refundId);
    await assert.rejects(rawInsert(refundId), /unique|duplicate/i);
  });

  it('refuses credit beyond what the invoice has, per component and in total', async () => {
    const big = await createTestRefund(server.db, {
      paymentId,
      amountPaise: 1,
    });
    // Over the invoice total (the refund itself is one paisa; claim more)
    await assert.rejects(
      rawInsert(big, {
        total_amount_paise: snapshot.totalAmountPaise,
        taxable_amount_paise: snapshot.taxableAmountPaise,
        cgst_paise: snapshot.cgstPaise,
        sgst_paise: snapshot.sgstPaise,
        igst_paise: snapshot.igstPaise,
        total_gst_paise: snapshot.totalGstPaise,
      }),
      /refund|exceed|credit/i,
    );
    // More GST than the invoice's, keeping the arithmetic consistent
    await assert.rejects(
      rawInsert(big, {
        cgst_paise: snapshot.cgstPaise + 1,
        total_gst_paise:
          snapshot.cgstPaise + 1 + snapshot.sgstPaise + snapshot.igstPaise,
        taxable_amount_paise: 0,
        total_amount_paise: 1,
      }),
    );
  });

  // Each tax component on its own: two notes that together credit 110% of
  // one component (and nothing in the others) must not both be accepted
  for (const component of ['taxable', 'cgst', 'sgst', 'igst'] as const) {
    it(`refuses credit that passes the invoice's ${component} even when every other amount fits`, async () => {
      const inter = component === 'igst';
      const made = await createInvoicedPayment(server.db, server.config, {
        at: TEST_PAID_AT,
        billing: inter ? undefined : { state: 'Rajasthan' },
      });
      const snap = made.snapshot;
      const cap = {
        taxable: snap.taxableAmountPaise,
        cgst: snap.cgstPaise,
        sgst: snap.sgstPaise,
        igst: snap.igstPaise,
      }[component];
      assert.ok(cap > 0, `${component} exists on this invoice`);
      const part = Math.ceil(cap * 0.55);
      const insertNote = async (refundId: string) =>
        transaction(server.db, async tx => {
          const seq = await tx.get<{ current_sequence: number }>(
            `INSERT INTO credit_note_sequences (fiscal_year, current_sequence)
             VALUES ($1, 1)
             ON CONFLICT (fiscal_year)
             DO UPDATE SET current_sequence = credit_note_sequences.current_sequence + 1
             RETURNING current_sequence`,
            [FY],
          );
          const n = Number(seq!.current_sequence);
          const gst = component === 'taxable' ? 0 : part;
          await tx.query(
            `INSERT INTO credit_notes (id, credit_note_number, invoice_id, payment_id,
               refund_id, fiscal_year, sequence_number, issued_at, taxable_amount_paise,
               cgst_paise, sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
               cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
               calculation_version, rounding_policy, reason, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15, $16, $17, 'v1', 'X', 'REFUND_PROCESSED', $8)`,
            [
              randomUUID(),
              `CN/${FY}/${String(n).padStart(6, '0')}`,
              made.invoice.id,
              made.payment.paymentId,
              refundId,
              FY,
              n,
              TEST_LATER.toISOString(),
              component === 'taxable' ? part : 0,
              component === 'cgst' ? part : 0,
              component === 'sgst' ? part : 0,
              component === 'igst' ? part : 0,
              gst,
              part,
              snap.cgstRateBasisPoints,
              snap.sgstRateBasisPoints,
              snap.igstRateBasisPoints,
            ],
          );
        });
      const refundA = await createTestRefund(server.db, {
        paymentId: made.payment.paymentId,
        amountPaise: part,
      });
      const refundB = await createTestRefund(server.db, {
        paymentId: made.payment.paymentId,
        amountPaise: part,
      });
      await insertNote(refundA);
      await assert.rejects(insertNote(refundB), /exceeds the invoice amount/);
      assert.equal((await notesOf(server, made.invoice.id)).length, 1);
    });
  }

  it('refuses a credit note whose cumulative credit would pass the invoice total', async () => {
    const rest = await server.db.get<{ left: string }>(
      `SELECT $1::bigint - COALESCE(SUM(total_amount_paise), 0) AS left
       FROM credit_notes WHERE invoice_id = $2`,
      [snapshot.totalAmountPaise, invoiceId],
    );
    const remaining = Number(rest!.left);
    // payment_refunds allows refunds up to the captured amount, so this
    // refund is legal there but would exceed what is left to credit
    const refundId = await createTestRefund(server.db, {
      paymentId,
      amountPaise: remaining,
    }).catch(() => null);
    if (refundId) {
      await rawInsert(refundId); // the exact remainder is fine
      const extra = await createTestRefund(server.db, {
        paymentId,
        amountPaise: 1,
      }).catch(() => null);
      if (extra) {
        await assert.rejects(rawInsert(extra, { cgst_paise: 0 }));
      }
    }
    const rows = await notesOf(server, invoiceId);
    assert.ok(sumOf(rows, 'total_amount_paise') <= snapshot.totalAmountPaise);
  });

  it('refuses a refund that belongs to another payment', async () => {
    const other = await createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
    });
    const foreign = await createTestRefund(server.db, {
      paymentId: other.payment.paymentId,
      amountPaise: 100,
    });
    await assert.rejects(rawInsert(foreign), /another payment|payment/i);
  });

  it('refuses a refund that is not PROCESSED', async () => {
    const { payment } = await createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
    });
    for (const status of ['PENDING', 'FAILED'] as const) {
      const refundId = await createTestRefund(server.db, {
        paymentId: payment.paymentId,
        amountPaise: 100,
        status,
      });
      // the guard reads the refund, so aim a credit note of this payment at it
      await assert.rejects(
        transaction(server.db, tx =>
          tx.query(
            `INSERT INTO credit_notes (id, credit_note_number, invoice_id, payment_id,
               refund_id, fiscal_year, sequence_number, issued_at, taxable_amount_paise,
               cgst_paise, sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
               cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
               calculation_version, rounding_policy, reason, created_at)
             SELECT $1, 'CN/' || $2 || '/' || lpad(s.current_sequence::text, 6, '0'),
               i.id, $3, $4, $2, s.current_sequence, now(), 100, 0, 0, 0, 0, 100,
               0, 0, 0, 'v1', 'X', 'REFUND_PROCESSED', now()
             FROM invoices i, credit_note_sequences s
             WHERE i.payment_id = $3 AND s.fiscal_year = $2`,
            [randomUUID(), FY, payment.paymentId, refundId],
          ),
        ),
        /PROCESSED|processed/,
      );
    }
  });

  it('refuses an amount that is not the refund, a wrong number and wrong component rates', async () => {
    const refundId = await createTestRefund(server.db, {
      paymentId,
      amountPaise: 50,
    });
    await assert.rejects(
      rawInsert(refundId, {
        total_amount_paise: 49,
        taxable_amount_paise: 49 - 0,
        cgst_paise: 0,
        sgst_paise: 0,
        igst_paise: 0,
        total_gst_paise: 0,
      }),
      /refund/i,
    );
    await assert.rejects(
      rawInsert(refundId, { credit_note_number: `CN/${FY}/999999` }),
    );
    await assert.rejects(
      rawInsert(refundId, { cgst_rate_basis_points: 1 }),
      /rate/i,
    );
    await assert.rejects(rawInsert(refundId, { total_gst_paise: 1 }));
    await assert.rejects(rawInsert(refundId, { status: 'CANCELLED' }));
  });

  it('rolls a failed issuance back without a gap in the numbers', async () => {
    const refundId = await createTestRefund(server.db, {
      paymentId,
      amountPaise: 30,
    });
    const last = async () =>
      Number(
        (
          await server.db.get<{ n: string }>(
            `SELECT COALESCE(MAX(current_sequence), 0) AS n FROM credit_note_sequences WHERE fiscal_year = $1`,
            [FY],
          )
        )?.n,
      );
    const before = await last();
    await assert.rejects(rawInsert(refundId, { reason: '   ' }));
    assert.equal(await last(), before);
    await rawInsert(refundId);
    assert.equal(await last(), before + 1);
  });
});

describe('Credit note reconciliation (read-only)', () => {
  let server: TestServer;

  before(async () => {
    server = await startTestServer({ invoicingEnabled: true });
    await recordTestApproval(server.db);
  });
  after(async () => {
    await server.close();
  });

  it('reports processed refunds missing a credit note with their age, and fully credited invoices; repairs nothing', async () => {
    const waiting = await createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
    });
    const missingRefund = await createTestRefund(server.db, {
      paymentId: waiting.payment.paymentId,
      amountPaise: 700,
      at: new Date(TEST_LATER.getTime() - 5 * 60 * 60 * 1000),
    });
    const full = await createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
    });
    const fullRefund = await createTestRefund(server.db, {
      paymentId: full.payment.paymentId,
      amountPaise: full.snapshot.totalAmountPaise,
    });
    await issue(server, fullRefund);

    const before = await countRows(server.db, 'credit_notes');
    const report = await listCreditNoteDiscrepancies(server.db, TEST_LATER, {
      limit: 50,
      offset: 0,
    });
    assert.equal(await countRows(server.db, 'credit_notes'), before);

    assert.equal(report.unresolvedCount, 1);
    assert.equal(report.missingCreditNotes.length, 1);
    assert.equal(report.missingCreditNotes[0].refundId, missingRefund);
    assert.equal(report.missingCreditNotes[0].amountPaise, 700);
    assert.equal(report.missingCreditNotes[0].ageHours, 5);
    assert.equal(
      report.missingCreditNotes[0].invoiceNumber,
      waiting.invoice.invoiceNumber,
    );
    assert.deepEqual(report.mismatches, []);
    assert.deepEqual(
      report.fullyCreditedInvoices.map(item => item.invoiceId),
      [full.invoice.id],
    );

    // Once the job runs, nothing is unresolved
    await reconcileMissingCreditNotes(contextOf(server));
    const after = await listCreditNoteDiscrepancies(server.db, TEST_LATER, {
      limit: 50,
      offset: 0,
    });
    assert.equal(after.unresolvedCount, 0);
    assert.equal(after.missingCreditNotes.length, 0);
  });

  it('reports credit notes that disagree with their refunds when the database guards were bypassed', async () => {
    const made = await createInvoicedPayment(server.db, server.config, {
      at: TEST_PAID_AT,
    });
    const refundId = await createTestRefund(server.db, {
      paymentId: made.payment.paymentId,
      amountPaise: 1000,
    });
    await issue(server, refundId);
    // A refund row is immutable too; simulate a disagreement the guards
    // would normally refuse by disabling them for this one statement
    await server.db.exec(`
      ALTER TABLE payment_refunds DISABLE TRIGGER trg_payment_refunds_guard;
      UPDATE payment_refunds SET amount_paise = 1100
        WHERE id = '${refundId}';
      ALTER TABLE payment_refunds ENABLE TRIGGER trg_payment_refunds_guard;
    `);
    const report = await listCreditNoteDiscrepancies(server.db, TEST_LATER, {
      limit: 50,
      offset: 0,
    });
    const item = report.mismatches.find(
      entry => entry.invoiceId === made.invoice.id,
    );
    assert.ok(item);
    assert.deepEqual(item.problems, ['CREDITED_TOTAL_DIFFERS_FROM_REFUNDS']);
    assert.equal(item.refunded.totalAmountPaise, 1100);
    assert.equal(item.credited.totalAmountPaise, 1000);
    assert.ok(report.unresolvedCount >= 1);
  });

  it('serves the report to finance staff only, and records that it was read', async () => {
    const anonymous = await server
      .createClient()
      .request('GET', '/api/finance/reconciliation/credit-notes');
    assert.ok([401, 403].includes(anonymous.status));

    const admin = await server.signInStaff(TEST_SUPER_ADMIN_EMAIL);
    const response = await admin.request(
      'GET',
      '/api/finance/reconciliation/credit-notes?limit=5',
    );
    assert.equal(response.status, 200);
    assert.equal(typeof response.body.unresolvedCount, 'number');
    assert.ok(Array.isArray(response.body.missingCreditNotes));
    assert.equal(response.body.page.limit, 5);
    const audit = await server.db.get(
      `SELECT id FROM finance_audit_log
       WHERE action = 'REPORT_EXPORTED' AND entity_id = 'CREDIT_NOTE_RECONCILIATION'`,
    );
    assert.ok(audit);

    const invalid = await admin.request(
      'GET',
      '/api/finance/reconciliation/credit-notes?limit=0',
    );
    assert.equal(invalid.status, 400);
  });
});
