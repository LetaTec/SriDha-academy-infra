import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { Database } from '../../../db/client.js';
import {
  discrepancies,
  expectedCreditNote,
  expectedInvoice,
  rupeesText,
} from '../../../test/documentVerify.js';
import type { InsertedFixtures } from '../../../test/documentFixtures.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import {
  fixtureDocuments,
  openFixtureDatabase,
} from '../../../test/documentRender.js';
import { extractPdf } from '../../../test/pdfText.js';
import { renderCreditNotePdf } from './creditNotePdf.js';
import { renderInvoicePdf } from './invoicePdf.js';
import { renderDocument } from './documents.service.js';
import { storeDocument } from './documents.store.js';

const NOW = () => new Date('2026-11-29T00:00:00.000Z');

describe('amounts printed on the page equal the database record, component by component', () => {
  let db: Database;
  let fx: InsertedFixtures;

  before(async () => {
    ({ db, fx } = await openFixtureDatabase());
  });
  after(async () => db.close());

  const render = async (kind: 'INVOICE' | 'CREDIT_NOTE', id: string) =>
    extractPdf(
      (
        await renderDocument(db, kind, id, {
          mode: 'ISSUE',
          legalConfig: TEST_ONLY_LEGAL_CONFIG,
        })
      ).bytes,
    );

  it('the verifier formats rupees independently (lakh and crore grouping, paise)', () => {
    assert.equal(rupeesText(0), '₹0.00');
    assert.equal(rupeesText(1), '₹0.01');
    assert.equal(rupeesText(90_101), '₹901.01');
    assert.equal(rupeesText(1_180_004), '₹11,800.04');
    assert.equal(rupeesText(10_000_000_00), '₹1,00,00,000.00');
  });

  for (const key of ['intra', 'inter', 'odd', 'asym']) {
    it(`invoice "${key}": extracted PDF text matches the snapshot in the database`, async () => {
      const extracted = await render('INVOICE', fx.invoices[key]!.invoiceId);
      const expected = await expectedInvoice(db, fx.invoices[key]!.invoiceId);
      assert.deepEqual(discrepancies(extracted, expected), []);
    });
  }

  for (const key of [
    'intra-partial',
    'intra-final',
    'inter-partial',
    'asym-partial',
  ]) {
    it(`credit note "${key}": extracted PDF text matches the credit note in the database`, async () => {
      const id = fx.creditNotes[key]!.creditNoteId;
      const extracted = await render('CREDIT_NOTE', id);
      assert.deepEqual(
        discrepancies(extracted, await expectedCreditNote(db, id)),
        [],
      );
    });
  }

  it('the asymmetric fixtures really have unequal CGST and SGST in the database', async () => {
    const invoice = await expectedInvoice(db, fx.invoices.asym!.invoiceId);
    assert.equal(invoice.taxes.cgst, 90_101n);
    assert.equal(invoice.taxes.sgst, 90_000n);
    const note = await expectedCreditNote(
      db,
      fx.creditNotes['asym-partial']!.creditNoteId,
    );
    assert.equal(note.taxes.cgst, 36_050n);
    assert.equal(note.taxes.sgst, 36_000n);
    // and the page states each against its own name
    const extracted = await render('INVOICE', fx.invoices.asym!.invoiceId);
    assert.match(extracted.text, /CGST\s+9%\s+₹10,000\.00\s+₹901\.01/);
    assert.match(extracted.text, /SGST\s+9%\s+₹10,000\.00\s+₹900\.00/);
  });

  describe('a document that swaps CGST and SGST is caught', () => {
    it('invoice: swapped components are reported by name', async () => {
      const id = fx.invoices.asym!.invoiceId;
      const swapped = await renderDocument(db, 'INVOICE', id, {
        mode: 'ISSUE',
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
      });
      // The unmodified document passes ...
      assert.deepEqual(
        discrepancies(
          await extractPdf(swapped.bytes),
          await expectedInvoice(db, id),
        ),
        [],
      );
      // ... a renderer that prints CGST in SGST's place and the reverse does not
      const wrong = await storeDocument(db, 'INVOICE', id, {
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
        now: NOW,
        renderers: {
          invoice: (model, options) =>
            renderInvoicePdf(
              {
                ...model,
                amounts: {
                  ...model.amounts,
                  cgst: model.amounts.sgst,
                  sgst: model.amounts.cgst,
                },
              },
              options,
            ),
        },
      });
      const problems = discrepancies(
        await extractPdf(wrong.document.content),
        await expectedInvoice(db, id),
      );
      assert.ok(
        problems.some(p => p.startsWith('CGST:')),
        problems.join('; '),
      );
      assert.ok(
        problems.some(p => p.startsWith('SGST:')),
        problems.join('; '),
      );
    });

    it('credit note: swapped components are reported by name', async () => {
      const id = fx.creditNotes['asym-partial']!.creditNoteId;
      const wrong = await storeDocument(db, 'CREDIT_NOTE', id, {
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
        now: NOW,
        renderers: {
          creditNote: (model, options) =>
            renderCreditNotePdf(
              {
                ...model,
                amounts: {
                  ...model.amounts,
                  cgst: model.amounts.sgst,
                  sgst: model.amounts.cgst,
                },
              },
              options,
            ),
        },
      });
      const problems = discrepancies(
        await extractPdf(wrong.document.content),
        await expectedCreditNote(db, id),
      );
      assert.ok(
        problems.some(p => p.startsWith('CGST:')),
        problems.join('; '),
      );
      assert.ok(
        problems.some(p => p.startsWith('SGST:')),
        problems.join('; '),
      );
    });

    it('with equal halves a swap cannot be seen, which is why the asymmetric fixtures exist', async () => {
      const id = fx.invoices.intra!.invoiceId;
      const bytes = (
        await renderDocument(db, 'INVOICE', id, {
          mode: 'ISSUE',
          legalConfig: TEST_ONLY_LEGAL_CONFIG,
        })
      ).bytes;
      const expected = await expectedInvoice(db, id);
      assert.equal(expected.taxes.cgst, expected.taxes.sgst);
      assert.deepEqual(discrepancies(await extractPdf(bytes), expected), []);
    });
  });

  it('every fixture document is covered by a database comparison', () => {
    assert.equal(fixtureDocuments(fx).length, 10 + 4);
  });
});
