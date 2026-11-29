import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  createInvoicedPayment,
  createTestRefund,
  recordTestApproval,
  TEST_LATER,
  TEST_PAID_AT,
} from '../../../test/invoicing.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import { extractPdf, hasText } from '../../../test/pdfText.js';
import { startTestServer } from '../../../test/testServer.js';
import { issueCreditNote } from '../invoices/creditNotes.service.js';
import { getInvoicingActivation } from '../invoices/invoicing.activation.js';
import { formatRupees } from './money.js';
import { storeDocument } from './documents.store.js';

// Documents drawn from records written by the real issuing code (not the
// fixed fixtures): the invoice flow, then a partial refund's credit note.
describe('documents from records issued by the real invoice and credit-note code', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  before(async () => {
    server = await startTestServer({ invoicingEnabled: true });
    await recordTestApproval(server.db);
  });
  after(async () => {
    await server.close();
  });

  it('renders the invoice and its credit note and states the stored figures', async () => {
    const { payment, invoice, snapshot } = await createInvoicedPayment(
      server.db,
      server.config,
      { at: TEST_PAID_AT },
    );
    const options = {
      legalConfig: TEST_ONLY_LEGAL_CONFIG,
      now: () => TEST_LATER,
    };
    const invoiceDoc = await storeDocument(
      server.db,
      'INVOICE',
      invoice.id,
      options,
    );
    const extracted = await extractPdf(invoiceDoc.document.content);
    assert.ok(hasText(extracted, invoice.invoiceNumber));
    assert.ok(
      hasText(extracted, formatRupees(BigInt(snapshot.totalAmountPaise))),
    );
    assert.ok(hasText(extracted, 'Maharashtra (27)'));
    assert.ok(hasText(extracted, 'Inter-state supply'));

    const activation = await getInvoicingActivation(
      server.db,
      server.config,
      TEST_LATER,
    );
    assert.ok(activation.active);
    const refundId = await createTestRefund(server.db, {
      paymentId: payment.paymentId,
      amountPaise: Math.floor(snapshot.totalAmountPaise / 4),
    });
    const issued = await issueCreditNote(
      { db: server.db, now: () => TEST_LATER },
      activation.approval,
      refundId,
    );
    assert.ok(issued.creditNote);
    const note = issued.creditNote;
    const noteDoc = await storeDocument(
      server.db,
      'CREDIT_NOTE',
      note.id,
      options,
    );
    const noteText = await extractPdf(noteDoc.document.content);
    assert.ok(hasText(noteText, note.creditNoteNumber));
    assert.ok(hasText(noteText, invoice.invoiceNumber));
    assert.ok(hasText(noteText, formatRupees(BigInt(note.totalAmountPaise))));
    assert.ok(
      hasText(
        noteText,
        `Remaining invoice balance ${formatRupees(BigInt(snapshot.totalAmountPaise - note.totalAmountPaise))}`,
      ),
    );
    assert.notEqual(invoiceDoc.document.sha256, noteDoc.document.sha256);
  });
});
