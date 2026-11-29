import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { seedCatalogue } from '../../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  type Database,
} from '../../../db/client.js';
import {
  insertAllDocumentFixtures,
  insertCreditNoteFixture,
  insertInvoiceFixture,
  INVOICE_FIXTURES,
  CREDIT_NOTE_FIXTURES,
  type InsertedFixtures,
  type InvoiceFixture,
} from '../../../test/documentFixtures.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import { PRODUCTION_LEGAL_CONFIG } from './document.legal.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { renderInvoicePdf } from './invoicePdf.js';
import {
  getOrRenderDocument,
  renderDocument,
  verifyStoredDocument,
} from './documents.service.js';
import { storeDocument } from './documents.store.js';
import { TEMPLATE_VERSION } from './templateVersion.js';

const NOW = () => new Date('2026-11-29T00:00:00.000Z');
const options = { legalConfig: TEST_ONLY_LEGAL_CONFIG, now: NOW };

const sha = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

// Hash of every record a document is read from, to prove rendering and
// storing never touch them
const FINANCIAL_TABLES = [
  'payments',
  'payment_refunds',
  'payment_tax_snapshots',
  'invoices',
  'credit_notes',
  'invoice_sequences',
  'credit_note_sequences',
];
const financialDigest = async (db: Database) => {
  const out: string[] = [];
  for (const table of FINANCIAL_TABLES) {
    const row = await db.get<{ h: string }>(
      `SELECT md5(COALESCE(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM ${table} t`,
    );
    out.push(`${table}:${row!.h}`);
  }
  return out.join(',');
};

const documentCount = async (db: Database) =>
  Number(
    (await db.get<{ n: number | string }>(
      'SELECT COUNT(*) AS n FROM document_files',
    ))!.n,
  );

const refusesWith = async (code: string, run: () => Promise<unknown>) =>
  assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof DocumentError, String(error));
    assert.equal(error.code, code, error.message);
    return true;
  });

describe('document storage service', () => {
  let db: Database;
  let fx: InsertedFixtures;

  before(async () => {
    db = await openDatabase(':memory:');
    await runMigrations(db);
    await seedCatalogue(db);
    fx = await insertAllDocumentFixtures(db);
  });
  after(async () => {
    await db.close();
  });

  it('with the production legal configuration no real document can be issued or stored', async () => {
    for (const invoice of Object.values(fx.invoices)) {
      await refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete, () =>
        getOrRenderDocument(db, 'INVOICE', invoice.invoiceId, { now: NOW }),
      );
    }
    for (const note of Object.values(fx.creditNotes)) {
      await refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete, () =>
        getOrRenderDocument(db, 'CREDIT_NOTE', note.creditNoteId, {
          now: NOW,
        }),
      );
    }
    assert.equal(await documentCount(db), 0);
  });

  it('renderDocument in ISSUE mode refuses unresolved legal details too (not only storage does)', async () => {
    await refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete, () =>
      renderDocument(db, 'INVOICE', fx.invoices.intra.invoiceId, {
        mode: 'ISSUE',
        legalConfig: PRODUCTION_LEGAL_CONFIG,
      }),
    );
    await refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete, () =>
      renderDocument(
        db,
        'CREDIT_NOTE',
        fx.creditNotes['intra-partial'].creditNoteId,
        {
          mode: 'ISSUE',
          legalConfig: PRODUCTION_LEGAL_CONFIG,
        },
      ),
    );
  });

  it('refuses an unknown invoice or credit note', async () => {
    await refusesWith(DOCUMENT_ERROR.invoiceNotFound, () =>
      storeDocument(db, 'INVOICE', 'nope', options),
    );
    await refusesWith(DOCUMENT_ERROR.creditNoteNotFound, () =>
      storeDocument(db, 'CREDIT_NOTE', 'nope', options),
    );
  });

  it('renders and stores an invoice once, then always returns the stored bytes without rendering again', async () => {
    const before = await financialDigest(db);
    let renders = 0;
    const counting = {
      invoice: (...args: Parameters<typeof renderInvoicePdf>) => {
        renders += 1;
        return renderInvoicePdf(...args);
      },
    };
    const first = await storeDocument(
      db,
      'INVOICE',
      fx.invoices.intra.invoiceId,
      {
        ...options,
        renderers: counting,
      },
    );
    assert.equal(first.created, true);
    assert.equal(renders, 1);
    assert.equal(first.document.templateVersion, TEMPLATE_VERSION);
    assert.equal(first.document.sha256, sha(first.document.content));
    assert.equal(first.document.byteSize, first.document.content.length);
    assert.equal(first.document.content.subarray(0, 5).toString(), '%PDF-');

    const second = await storeDocument(
      db,
      'INVOICE',
      fx.invoices.intra.invoiceId,
      {
        ...options,
        renderers: counting,
      },
    );
    assert.equal(second.created, false);
    assert.equal(renders, 1, 'a stored document is never rendered again');
    assert.deepEqual(second.document.content, first.document.content);
    assert.equal(second.document.sha256, first.document.sha256);
    assert.equal(await documentCount(db), 1);
    assert.equal(
      await financialDigest(db),
      before,
      'financial records untouched',
    );
    assert.deepEqual(
      await verifyStoredDocument(db, {
        kind: 'INVOICE',
        id: fx.invoices.intra.invoiceId,
      }),
      {
        ok: true,
        problems: [],
      },
    );
  });

  it('stores a credit note, and concurrent callers all receive the one stored document', async () => {
    const id = fx.creditNotes['intra-final'].creditNoteId;
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        storeDocument(db, 'CREDIT_NOTE', id, options),
      ),
    );
    assert.equal(results.filter(r => r.created).length, 1);
    assert.equal(new Set(results.map(r => r.document.sha256)).size, 1);
    const rows = await db.get<{ n: number | string }>(
      'SELECT COUNT(*) AS n FROM document_files WHERE credit_note_id = $1',
      [id],
    );
    assert.equal(Number(rows!.n), 1);
  });

  it('is immutable: a changed renderer or template version never alters what was stored', async () => {
    const target = {
      kind: 'INVOICE' as const,
      id: fx.invoices.inter.invoiceId,
    };
    const original = await storeDocument(db, 'INVOICE', target.id, {
      ...options,
      templateVersion: 'v1',
    });
    assert.equal(original.document.templateVersion, 'v1');

    const changedLegal = {
      ...TEST_ONLY_LEGAL_CONFIG,
      termsText: { value: 'Completely different terms', proposed: null },
    };
    const changed = {
      invoice: (model: Parameters<typeof renderInvoicePdf>[0]) =>
        renderInvoicePdf(model, { mode: 'ISSUE', legal: changedLegal }),
    };
    const again = await storeDocument(db, 'INVOICE', target.id, {
      legalConfig: changedLegal,
      now: () => new Date('2030-01-01T00:00:00Z'),
      templateVersion: 'v2',
      renderers: changed,
    });
    assert.equal(again.created, false);
    assert.deepEqual(again.document.content, original.document.content);
    assert.equal(again.document.sha256, original.document.sha256);
    assert.equal(again.document.templateVersion, 'v1');

    // A forced re-render (not stored) really differs
    const forced = await renderDocument(db, 'INVOICE', target.id, {
      mode: 'ISSUE',
      legalConfig: changedLegal,
    });
    assert.notEqual(sha(forced.bytes), original.document.sha256);

    // The row is unchanged, and the database refuses to change it
    const row = await db.get<{ sha256: string; template_version: string }>(
      'SELECT sha256, template_version FROM document_files WHERE invoice_id = $1',
      [target.id],
    );
    assert.equal(row!.sha256, original.document.sha256);
    assert.equal(row!.template_version, 'v1');
    await assert.rejects(
      db.query(
        `UPDATE document_files SET template_version = 'v2' WHERE invoice_id = $1`,
        [target.id],
      ),
      /immutable/,
    );
    await assert.rejects(
      db.query('DELETE FROM document_files WHERE invoice_id = $1', [target.id]),
      /immutable/,
    );
  });

  it('SPECIMEN rendering is never stored', async () => {
    const before = await documentCount(db);
    const specimen = await renderDocument(
      db,
      'INVOICE',
      fx.invoices.odd.invoiceId,
      {
        mode: 'SPECIMEN',
        legalConfig: PRODUCTION_LEGAL_CONFIG,
      },
    );
    assert.equal(specimen.mode, 'SPECIMEN');
    assert.ok(
      specimen.texts.some(t => t.includes('SPECIMEN, NOT A TAX INVOICE')),
    );
    assert.equal(await documentCount(db), before);
  });

  it('verifyStoredDocument reports a missing document', async () => {
    const result = await verifyStoredDocument(db, {
      kind: 'INVOICE',
      id: fx.invoices.odd.invoiceId,
    });
    assert.equal(result.ok, false);
    assert.match(result.problems[0], /no stored document/);
  });
});

// Corrupted records (the database's own guards normally forbid them: a
// guard or constraint is lifted inside one transaction to plant the fault).
describe('documents refuse inconsistent records and store nothing', () => {
  let db: Database;
  let counter = 0;

  before(async () => {
    db = await openDatabase(':memory:');
    await runMigrations(db);
    await seedCatalogue(db);
  });
  after(async () => {
    await db.close();
  });

  // A new invoice (and optionally one credit note) just for this fault
  const fresh = async (withCredit = false) => {
    counter += 1;
    const base = INVOICE_FIXTURES[0];
    const fixture: InvoiceFixture = {
      ...base,
      key: `c${counter}`,
      email: `corrupt${counter}@example.com`,
      providerPaymentId: `pay_CORRUPT${counter}`,
    };
    const invoice = await insertInvoiceFixture(db, fixture);
    const credit = withCredit
      ? await insertCreditNoteFixture(
          db,
          {
            ...CREDIT_NOTE_FIXTURES[0],
            key: `c${counter}`,
            providerRefundId: `rfnd_CORRUPT${counter}`,
            receipt: `rcpt_CORRUPT${counter}`,
          },
          invoice,
        )
      : null;
    return { invoice, credit };
  };

  // Runs `statements` with user triggers off (and optionally a constraint
  // dropped), then restores them, all in one transaction
  const corrupt = (
    statements: string[],
    table?: { name: string; drop?: string; add?: string },
  ) =>
    db.transaction(async tx => {
      await tx.exec('SET LOCAL session_replication_role = replica');
      if (table?.drop)
        await tx.exec(
          `ALTER TABLE ${table.name} DROP CONSTRAINT ${table.drop}`,
        );
      for (const sql of statements) await tx.exec(sql);
      if (table?.drop && table.add) {
        await tx.exec(
          `ALTER TABLE ${table.name} ADD CONSTRAINT ${table.drop} ${table.add} NOT VALID`,
        );
      }
    });

  const expectRefusal = async (
    code: string,
    target: { kind: 'INVOICE' | 'CREDIT_NOTE'; id: string },
  ) => {
    const before = await documentCount(db);
    await refusesWith(code, () =>
      storeDocument(db, target.kind, target.id, options),
    );
    assert.equal(await documentCount(db), before, 'nothing stored');
  };

  it('the tax snapshot belongs to a different invoice: nothing is generated or stored (invoice and its credit note)', async () => {
    const a = await fresh(true);
    const b = await fresh();
    await corrupt([
      `UPDATE payment_tax_snapshots SET invoice_id = '${b.invoice.invoiceId}' WHERE payment_id = '${a.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.invoiceMismatch, {
      kind: 'INVOICE',
      id: a.invoice.invoiceId,
    });
    await expectRefusal(DOCUMENT_ERROR.invoiceMismatch, {
      kind: 'CREDIT_NOTE',
      id: a.credit!.creditNoteId,
    });
    // the other invoice is untouched and still produces its document
    const ok = await storeDocument(db, 'INVOICE', b.invoice.invoiceId, options);
    assert.equal(ok.created, true);
  });

  it('the tax snapshots of two payments are swapped: nothing is generated or stored for either (invoice and credit note)', async () => {
    const a = await fresh(true);
    const b = await fresh();
    // Each invoice now finds, by its payment, a snapshot written for the
    // other invoice
    await corrupt([
      `UPDATE payment_tax_snapshots SET payment_id = 'tmp-swap' WHERE payment_id = '${a.invoice.paymentId}'`,
      `UPDATE payment_tax_snapshots SET payment_id = '${a.invoice.paymentId}' WHERE payment_id = '${b.invoice.paymentId}'`,
      `UPDATE payment_tax_snapshots SET payment_id = '${b.invoice.paymentId}' WHERE payment_id = 'tmp-swap'`,
    ]);
    for (const target of [
      { kind: 'INVOICE' as const, id: a.invoice.invoiceId },
      { kind: 'INVOICE' as const, id: b.invoice.invoiceId },
      { kind: 'CREDIT_NOTE' as const, id: a.credit!.creditNoteId },
    ]) {
      await expectRefusal(DOCUMENT_ERROR.invoiceMismatch, target);
    }
  });

  it("the tax snapshot names a payment that is not the invoice's: no document", async () => {
    const a = await fresh(true);
    await corrupt([
      `UPDATE payment_tax_snapshots SET payment_id = 'some-other-payment' WHERE payment_id = '${a.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.snapshotMissing, {
      kind: 'INVOICE',
      id: a.invoice.invoiceId,
    });
    await expectRefusal(DOCUMENT_ERROR.snapshotMissing, {
      kind: 'CREDIT_NOTE',
      id: a.credit!.creditNoteId,
    });
  });

  it('payment amount differs from the invoice total', async () => {
    const { invoice } = await fresh();
    await corrupt([
      `UPDATE payments SET amount_paise = amount_paise + 1 WHERE id = '${invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.invoiceTotalMismatch, {
      kind: 'INVOICE',
      id: invoice.invoiceId,
    });
  });

  it('snapshot total is not taxable plus GST', async () => {
    const { invoice } = await fresh();
    await corrupt(
      [
        `UPDATE payment_tax_snapshots SET total_amount_paise = total_amount_paise + 1 WHERE payment_id = '${invoice.paymentId}'`,
        `UPDATE payments SET amount_paise = amount_paise + 1 WHERE id = '${invoice.paymentId}'`,
      ],
      {
        name: 'payment_tax_snapshots',
        drop: 'snapshots_total_sum_check',
        add: 'CHECK (total_amount_paise = taxable_amount_paise + total_gst_paise)',
      },
    );
    await expectRefusal(DOCUMENT_ERROR.totalMismatch, {
      kind: 'INVOICE',
      id: invoice.invoiceId,
    });
  });

  it('GST is not the sum of its components', async () => {
    const { invoice } = await fresh();
    await corrupt(
      [
        `UPDATE payment_tax_snapshots SET cgst_paise = cgst_paise + 1 WHERE payment_id = '${invoice.paymentId}'`,
      ],
      {
        name: 'payment_tax_snapshots',
        drop: 'snapshots_gst_sum_check',
        add: 'CHECK (total_gst_paise = cgst_paise + sgst_paise + igst_paise)',
      },
    );
    await expectRefusal(DOCUMENT_ERROR.gstComponentMismatch, {
      kind: 'INVOICE',
      id: invoice.invoiceId,
    });
  });

  it('missing snapshot, TEST payment, wrong currency, unpaid payment', async () => {
    const a = await fresh();
    await corrupt([
      `DELETE FROM payment_tax_snapshots WHERE payment_id = '${a.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.snapshotMissing, {
      kind: 'INVOICE',
      id: a.invoice.invoiceId,
    });

    const b = await fresh();
    await corrupt([
      `UPDATE payments SET provider = 'TEST' WHERE id = '${b.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.paymentIsTest, {
      kind: 'INVOICE',
      id: b.invoice.invoiceId,
    });

    const c = await fresh();
    await corrupt([
      `UPDATE payments SET currency = 'USD' WHERE id = '${c.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.currencyNotInr, {
      kind: 'INVOICE',
      id: c.invoice.invoiceId,
    });

    const d = await fresh();
    await corrupt([
      `UPDATE payments SET status = 'FAILED' WHERE id = '${d.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.paymentNotPaid, {
      kind: 'INVOICE',
      id: d.invoice.invoiceId,
    });
  });

  it('blank required recipient field and extremely long text', async () => {
    const a = await fresh();
    await corrupt([
      `UPDATE payment_tax_snapshots SET recipient_city = '  ' WHERE payment_id = '${a.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.recipientIncomplete, {
      kind: 'INVOICE',
      id: a.invoice.invoiceId,
    });

    const b = await fresh();
    await corrupt([
      `UPDATE payment_tax_snapshots SET recipient_name = repeat('N', 100000) WHERE payment_id = '${b.invoice.paymentId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.textTooLong, {
      kind: 'INVOICE',
      id: b.invoice.invoiceId,
    });
  });

  it('credit note: refund not PROCESSED, rates differ, credit exceeds the invoice, credit differs from the refund', async () => {
    const a = await fresh(true);
    await corrupt([
      `UPDATE payment_refunds SET status = 'PENDING' WHERE id = '${a.credit!.refundId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.refundNotProcessed, {
      kind: 'CREDIT_NOTE',
      id: a.credit!.creditNoteId,
    });

    const b = await fresh(true);
    await corrupt([
      `UPDATE credit_notes SET cgst_rate_basis_points = 600 WHERE id = '${b.credit!.creditNoteId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.ratesMismatch, {
      kind: 'CREDIT_NOTE',
      id: b.credit!.creditNoteId,
    });

    const c = await fresh(true);
    await corrupt([
      `UPDATE credit_notes SET taxable_amount_paise = 2000000, total_amount_paise = 2045000 WHERE id = '${c.credit!.creditNoteId}'`,
      `UPDATE payment_refunds SET amount_paise = 2045000 WHERE id = '${c.credit!.refundId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.creditExceedsInvoice, {
      kind: 'CREDIT_NOTE',
      id: c.credit!.creditNoteId,
    });

    const d = await fresh(true);
    await corrupt([
      `UPDATE payment_refunds SET amount_paise = amount_paise + 1 WHERE id = '${d.credit!.refundId}'`,
    ]);
    await expectRefusal(DOCUMENT_ERROR.creditTotalMismatch, {
      kind: 'CREDIT_NOTE',
      id: d.credit!.creditNoteId,
    });
  });

  it('a customer name the fonts cannot draw refuses the document: nothing is stored and no "?" is ever printed', async () => {
    const { invoice } = await fresh();
    const stored = await documentCount(db);
    await corrupt([
      `UPDATE payment_tax_snapshots SET recipient_name = 'Asha 中文 Verma' WHERE payment_id = '${invoice.paymentId}'`,
    ]);
    await refusesWith(DOCUMENT_ERROR.unsupportedCharacters, () =>
      storeDocument(db, 'INVOICE', invoice.invoiceId, options),
    );
    await refusesWith(DOCUMENT_ERROR.unsupportedCharacters, () =>
      renderDocument(db, 'INVOICE', invoice.invoiceId, {
        mode: 'ISSUE',
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
      }),
    );
    assert.equal(await documentCount(db), stored);
  });
});
