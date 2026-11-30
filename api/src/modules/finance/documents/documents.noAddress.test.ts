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
import { storeDocument } from './documents.store.js';

// Checkout no longer asks an individual for a street address. Their invoice
// and credit note must still be issued and drawn, naming their city.
describe('invoice and credit note for an individual without a street address', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  before(async () => {
    server = await startTestServer({ invoicingEnabled: true });
    await recordTestApproval(server.db);
  });
  after(async () => {
    await server.close();
  });

  it('issues the invoice with the city as the recipient address, and draws both documents', async () => {
    const { payment, invoice, snapshot } = await createInvoicedPayment(
      server.db,
      server.config,
      { at: TEST_PAID_AT, billing: { withoutStreetAddress: true } },
    );
    const stored = await server.db.get<{ address_line1: string | null }>(
      'SELECT address_line1 FROM payments WHERE id = $1',
      [payment.paymentId],
    );
    assert.equal(stored?.address_line1, null, 'the payment has no street');
    assert.equal(snapshot.recipientAddressLine1, 'Mumbai');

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
    const text = await extractPdf(invoiceDoc.document.content);
    assert.ok(hasText(text, invoice.invoiceNumber));
    assert.ok(hasText(text, 'Mumbai'));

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
    const noteDoc = await storeDocument(
      server.db,
      'CREDIT_NOTE',
      issued.creditNote.id,
      options,
    );
    const noteText = await extractPdf(noteDoc.document.content);
    assert.ok(hasText(noteText, issued.creditNote.creditNoteNumber));
    assert.ok(hasText(noteText, 'Mumbai'));
  });
});
