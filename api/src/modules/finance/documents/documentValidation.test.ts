import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  sampleCreditNoteSource,
  sampleInvoiceSource,
} from '../../../test/documentRows.js';
import {
  DOCUMENT_ERROR,
  DocumentError,
  type DocumentErrorCode,
} from './documentError.js';
import {
  buildCreditNoteModel,
  buildInvoiceModel,
  type CreditNoteSource,
  type InvoiceSource,
} from './documentModel.js';
import {
  validateCreditNoteModel,
  validateInvoiceModel,
} from './documentValidation.js';

const invoiceCheck = (source: InvoiceSource) =>
  validateInvoiceModel(buildInvoiceModel(source));
const creditCheck = (source: CreditNoteSource) =>
  validateCreditNoteModel(buildCreditNoteModel(source));

const refuses = (code: DocumentErrorCode, run: () => unknown) =>
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof DocumentError, String(error));
    assert.equal(error.code, code, error.message);
    return true;
  });

describe('invoice model validation', () => {
  it('accepts a consistent invoice', () => {
    const model = buildInvoiceModel(sampleInvoiceSource());
    validateInvoiceModel(model);
    assert.equal(model.amounts.total, 1_180_000n);
    assert.equal(model.supplier.stateName, 'Rajasthan');
    assert.equal(model.placeOfSupplyStateName, 'Rajasthan');
    assert.equal(model.item.quantity, 1n);
  });

  it('refuses a missing snapshot', () => {
    refuses(DOCUMENT_ERROR.snapshotMissing, () =>
      invoiceCheck(sampleInvoiceSource({ snapshot: null })),
    );
  });

  it('refuses a snapshot whose total is not taxable plus GST', () => {
    refuses(DOCUMENT_ERROR.totalMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          snapshot: { total_amount_paise: '1180001' },
          payment: { amount_paise: 1_180_001 },
        }),
      ),
    );
  });

  it('refuses GST that is not the sum of its components', () => {
    refuses(DOCUMENT_ERROR.gstComponentMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          snapshot: {
            total_gst_paise: '180001',
            total_amount_paise: '1180001',
          },
          payment: { amount_paise: 1_180_001 },
        }),
      ),
    );
  });

  it('refuses a payment amount that differs from the invoice total', () => {
    refuses(DOCUMENT_ERROR.invoiceTotalMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({ payment: { amount_paise: 1_179_999 } }),
      ),
    );
  });

  it('refuses a payment that is not PAID, is a TEST payment, or is not in INR', () => {
    refuses(DOCUMENT_ERROR.paymentNotPaid, () =>
      invoiceCheck(sampleInvoiceSource({ payment: { status: 'CREATED' } })),
    );
    refuses(DOCUMENT_ERROR.paymentIsTest, () =>
      invoiceCheck(sampleInvoiceSource({ payment: { provider: 'TEST' } })),
    );
    refuses(DOCUMENT_ERROR.currencyNotInr, () =>
      invoiceCheck(sampleInvoiceSource({ payment: { currency: 'USD' } })),
    );
  });

  it('refuses an invoice that is not ISSUED', () => {
    refuses(DOCUMENT_ERROR.invoiceStatusInvalid, () =>
      invoiceCheck(sampleInvoiceSource({ invoice: { status: 'CANCELLED' } })),
    );
  });

  it('refuses negative, fractional or unsafe amounts', () => {
    for (const bad of ['-1', '1.5', 'abc', null, '9007199254740993.5']) {
      refuses(DOCUMENT_ERROR.invalidAmount, () =>
        invoiceCheck(sampleInvoiceSource({ snapshot: { cgst_paise: bad } })),
      );
    }
    refuses(DOCUMENT_ERROR.invalidAmount, () =>
      invoiceCheck(
        sampleInvoiceSource({ snapshot: { cgst_rate_basis_points: -5 } }),
      ),
    );
  });

  it('refuses a malformed invoice number or a fiscal year that disagrees with it or the issue date', () => {
    refuses(DOCUMENT_ERROR.invalidNumber, () =>
      invoiceCheck(
        sampleInvoiceSource({ invoice: { invoice_number: 'INV-1' } }),
      ),
    );
    refuses(DOCUMENT_ERROR.invalidNumber, () =>
      invoiceCheck(
        sampleInvoiceSource({ invoice: { invoice_number: 'INV/26-27/00001' } }),
      ),
    );
    refuses(DOCUMENT_ERROR.fiscalYearMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          invoice: { invoice_number: 'INV/25-26/000001' },
        }),
      ),
    );
    refuses(DOCUMENT_ERROR.fiscalYearMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          invoice: {
            fiscal_year: '25-26',
            invoice_number: 'INV/25-26/000001',
          },
        }),
      ),
    );
  });

  it('refuses a supply type that disagrees with the tax components', () => {
    refuses(DOCUMENT_ERROR.supplyTypeMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          snapshot: {
            supply_type: 'INTER_STATE',
          },
        }),
      ),
    );
    refuses(DOCUMENT_ERROR.supplyTypeMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          snapshot: {
            cgst_paise: '0',
            sgst_paise: '0',
            igst_paise: '180000',
            cgst_rate_basis_points: 0,
            sgst_rate_basis_points: 0,
            igst_rate_basis_points: 1800,
          },
        }),
      ),
    );
  });

  it('refuses IGST amounts on an intra-state supply even when the IGST rate is zero', () => {
    refuses(DOCUMENT_ERROR.supplyTypeMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({
          snapshot: {
            cgst_paise: '45000',
            sgst_paise: '45000',
            igst_paise: '90000',
          },
        }),
      ),
    );
  });

  it('holds the item line to unit price times quantity equals the taxable value', () => {
    refuses(DOCUMENT_ERROR.totalMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({ payment: { unit_price_paise: 999_999 } }),
      ),
    );
    invoiceCheck(
      sampleInvoiceSource({
        payment: { unit_price_paise: 500_000, quantity: 2 },
      }),
    );
  });

  it('refuses a recipient with a missing or blank required field, or a business without a GSTIN', () => {
    for (const field of [
      'recipient_name',
      'recipient_email',
      'recipient_mobile',
      'recipient_address_line1',
      'recipient_city',
      'recipient_state',
      'recipient_pin_code',
    ]) {
      refuses(DOCUMENT_ERROR.recipientIncomplete, () =>
        invoiceCheck(sampleInvoiceSource({ snapshot: { [field]: null } })),
      );
      refuses(DOCUMENT_ERROR.recipientIncomplete, () =>
        invoiceCheck(sampleInvoiceSource({ snapshot: { [field]: '   ' } })),
      );
    }
    refuses(DOCUMENT_ERROR.recipientIncomplete, () =>
      invoiceCheck(
        sampleInvoiceSource({
          snapshot: { recipient_customer_type: 'BUSINESS' },
        }),
      ),
    );
    refuses(DOCUMENT_ERROR.recipientIncomplete, () =>
      invoiceCheck(
        sampleInvoiceSource({ snapshot: { place_of_supply_state_code: '99' } }),
      ),
    );
  });

  it('refuses extremely long text instead of laying it out', () => {
    refuses(DOCUMENT_ERROR.textTooLong, () =>
      invoiceCheck(
        sampleInvoiceSource({ snapshot: { recipient_name: 'A'.repeat(500) } }),
      ),
    );
    refuses(DOCUMENT_ERROR.textTooLong, () =>
      invoiceCheck(
        sampleInvoiceSource({
          payment: { item_description: 'x'.repeat(100_000) },
        }),
      ),
    );
  });

  it('accepts a long but reasonable description (it wraps)', () => {
    invoiceCheck(
      sampleInvoiceSource({
        payment: { item_description: 'word '.repeat(150).trim() },
      }),
    );
  });

  it('keeps a missing item description as null (rendered as "not recorded")', () => {
    const model = buildInvoiceModel(
      sampleInvoiceSource({ payment: { item_description: null } }),
    );
    validateInvoiceModel(model);
    assert.equal(model.item.description, null);
  });
});

describe('credit note model validation', () => {
  it('accepts a consistent credit note and computes cumulative and remaining', () => {
    const model = buildCreditNoteModel(sampleCreditNoteSource());
    validateCreditNoteModel(model);
    assert.equal(model.amounts.total, 295_000n);
    assert.equal(model.cumulative.total, 295_000n);
    assert.equal(model.remainingPaise, 1_180_000n - 295_000n);
    assert.equal(model.invoice.invoiceNumber, 'INV/26-27/000001');
  });

  it('counts earlier credit notes in the cumulative total', () => {
    const earlier = {
      id: 'cn-0',
      taxable_amount_paise: '100000',
      cgst_paise: '9000',
      sgst_paise: '9000',
      igst_paise: '0',
      total_gst_paise: '18000',
      total_amount_paise: '118000',
    };
    const source = sampleCreditNoteSource();
    const model = buildCreditNoteModel({
      ...source,
      credits: [earlier, source.creditNote],
    });
    validateCreditNoteModel(model);
    assert.equal(model.cumulative.total, 413_000n);
    assert.equal(model.remainingPaise, 1_180_000n - 413_000n);
  });

  it('refuses a refund that is not PROCESSED', () => {
    refuses(DOCUMENT_ERROR.refundNotProcessed, () =>
      creditCheck(sampleCreditNoteSource({ refund: { status: 'PENDING' } })),
    );
    refuses(DOCUMENT_ERROR.refundNotProcessed, () =>
      creditCheck(sampleCreditNoteSource({ refund: { status: 'FAILED' } })),
    );
  });

  it('refuses a missing refund, invoice, payment or snapshot', () => {
    refuses(DOCUMENT_ERROR.refundPaymentMismatch, () =>
      creditCheck(sampleCreditNoteSource({ refund: null })),
    );
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(sampleCreditNoteSource({ invoice: null })),
    );
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(sampleCreditNoteSource({ payment: null })),
    );
    refuses(DOCUMENT_ERROR.snapshotMissing, () =>
      creditCheck(sampleCreditNoteSource({ snapshot: null })),
    );
  });

  it('refuses a refund of another payment, or an invoice of another payment', () => {
    refuses(DOCUMENT_ERROR.refundPaymentMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ refund: { payment_id: 'pay-other' } }),
      ),
    );
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ invoice: { payment_id: 'pay-other' } }),
      ),
    );
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ creditNote: { invoice_id: 'inv-other' } }),
      ),
    );
  });

  it('refuses a credit total that differs from the refund', () => {
    refuses(DOCUMENT_ERROR.creditTotalMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ refund: { amount_paise: 295_001 } }),
      ),
    );
  });

  it('refuses credit amounts that do not add up', () => {
    refuses(DOCUMENT_ERROR.totalMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: { total_amount_paise: '295001' },
          refund: { amount_paise: 295_001 },
        }),
      ),
    );
    refuses(DOCUMENT_ERROR.gstComponentMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: {
            total_gst_paise: '45001',
            total_amount_paise: '295001',
          },
          refund: { amount_paise: 295_001 },
        }),
      ),
    );
  });

  it('refuses rates that differ from the invoice snapshot', () => {
    refuses(DOCUMENT_ERROR.ratesMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ creditNote: { cgst_rate_basis_points: 600 } }),
      ),
    );
  });

  it('refuses credits that together exceed the invoice, in total or in one component', () => {
    refuses(DOCUMENT_ERROR.creditExceedsInvoice, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: {
            taxable_amount_paise: '1000001',
            cgst_paise: '90000',
            sgst_paise: '90000',
            total_gst_paise: '180000',
            total_amount_paise: '1180001',
          },
          refund: { amount_paise: 1_180_001 },
        }),
      ),
    );
    const earlier = {
      id: 'cn-0',
      taxable_amount_paise: '800000',
      cgst_paise: '72000',
      sgst_paise: '72000',
      igst_paise: '0',
      total_gst_paise: '144000',
      total_amount_paise: '944000',
    };
    const source = sampleCreditNoteSource();
    refuses(DOCUMENT_ERROR.creditExceedsInvoice, () =>
      creditCheck({ ...source, credits: [earlier, source.creditNote] }),
    );
  });

  it('refuses a credit that exceeds only the taxable value, or only one tax component, while the total still fits', () => {
    // taxable one paisa over, CGST one paisa under: the total is within the invoice
    refuses(DOCUMENT_ERROR.creditExceedsInvoice, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: {
            taxable_amount_paise: '1000001',
            cgst_paise: '89999',
            sgst_paise: '90000',
            total_gst_paise: '179999',
            total_amount_paise: '1180000',
          },
          refund: { amount_paise: 1_180_000 },
        }),
      ),
    );
    // CGST one paisa over, SGST one paisa under
    refuses(DOCUMENT_ERROR.creditExceedsInvoice, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: {
            taxable_amount_paise: '1000000',
            cgst_paise: '90001',
            sgst_paise: '89999',
            total_gst_paise: '180000',
            total_amount_paise: '1180000',
          },
          refund: { amount_paise: 1_180_000 },
        }),
      ),
    );
    // SGST over, CGST under
    refuses(DOCUMENT_ERROR.creditExceedsInvoice, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: {
            taxable_amount_paise: '1000000',
            cgst_paise: '89999',
            sgst_paise: '90001',
            total_gst_paise: '180000',
            total_amount_paise: '1180000',
          },
          refund: { amount_paise: 1_180_000 },
        }),
      ),
    );
    // exactly the invoice is fine
    creditCheck(
      sampleCreditNoteSource({
        creditNote: {
          taxable_amount_paise: '1000000',
          cgst_paise: '90000',
          sgst_paise: '90000',
          total_gst_paise: '180000',
          total_amount_paise: '1180000',
        },
        refund: { amount_paise: 1_180_000 },
      }),
    );
  });

  it('refuses an inter-state credit that exceeds only the IGST while the total still fits', () => {
    const inter = {
      supply_type: 'INTER_STATE',
      place_of_supply_state_code: '27',
      recipient_state: 'Maharashtra',
      recipient_state_code: '27',
      cgst_paise: '0',
      sgst_paise: '0',
      igst_paise: '180000',
      cgst_rate_basis_points: 0,
      sgst_rate_basis_points: 0,
      igst_rate_basis_points: 1800,
    };
    const credit = (taxable: string, igst: string) => ({
      taxable_amount_paise: taxable,
      cgst_paise: '0',
      sgst_paise: '0',
      igst_paise: igst,
      total_gst_paise: igst,
      total_amount_paise: '1180000',
      cgst_rate_basis_points: 0,
      sgst_rate_basis_points: 0,
      igst_rate_basis_points: 1800,
    });
    refuses(DOCUMENT_ERROR.creditExceedsInvoice, () =>
      creditCheck(
        sampleCreditNoteSource({
          snapshot: inter,
          creditNote: credit('999999', '180001'),
          refund: { amount_paise: 1_180_000 },
        }),
      ),
    );
    creditCheck(
      sampleCreditNoteSource({
        snapshot: inter,
        creditNote: credit('1000000', '180000'),
        refund: { amount_paise: 1_180_000 },
      }),
    );
  });

  it('refuses a credit note number or fiscal year in the wrong form', () => {
    refuses(DOCUMENT_ERROR.invalidNumber, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: { credit_note_number: 'CN/26-27/1' },
        }),
      ),
    );
    refuses(DOCUMENT_ERROR.fiscalYearMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({
          creditNote: { credit_note_number: 'CN/25-26/000001' },
        }),
      ),
    );
  });

  it('also holds the original invoice to its own rules (payment must be PAID, not TEST, in INR)', () => {
    refuses(DOCUMENT_ERROR.paymentIsTest, () =>
      creditCheck(sampleCreditNoteSource({ payment: { provider: 'TEST' } })),
    );
    refuses(DOCUMENT_ERROR.invoiceTotalMismatch, () =>
      creditCheck(sampleCreditNoteSource({ payment: { amount_paise: 1 } })),
    );
  });
});

describe('customer text the fonts cannot draw', () => {
  const field = (name: string, value: string) =>
    sampleInvoiceSource({ snapshot: { [name]: value } });

  it('refuses each recipient text field with a typed error that names the field', () => {
    for (const [column, label] of [
      ['recipient_name', 'recipient_name'],
      ['recipient_address_line1', 'recipient_address_line1'],
      ['recipient_city', 'recipient_city'],
    ] as const) {
      assert.throws(
        () => invoiceCheck(field(column, 'Asha 中 Verma')),
        (error: unknown) => {
          assert.ok(error instanceof DocumentError);
          assert.equal(error.code, DOCUMENT_ERROR.unsupportedCharacters);
          assert.equal(error.details.field, label);
          assert.ok(!JSON.stringify(error.details).includes('Asha'));
          return true;
        },
      );
    }
  });

  it('refuses emoji, Arabic, Kannada and other scripts with no font', () => {
    for (const name of ['Asha 😀', 'مرحبا', 'ಕನ್ನಡ', 'മലയാളം', 'ଓଡ଼ିଆ']) {
      refuses(DOCUMENT_ERROR.unsupportedCharacters, () =>
        invoiceCheck(field('recipient_name', name)),
      );
    }
  });

  it('accepts Devanagari, Tamil, Bengali, Gujarati, Telugu and Gurmukhi names and addresses', () => {
    for (const name of [
      'सुनीता क्षत्रिय',
      'கிருஷ்ணமூர்த்தி',
      'রবীন্দ্রনাথ ঠাকুর',
      'પટેલ ક્ષત્રિય',
      'శ్రీనివాస్ రెడ్డి',
      'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ',
    ]) {
      assert.doesNotThrow(() => invoiceCheck(field('recipient_name', name)));
      assert.doesNotThrow(() =>
        invoiceCheck(field('recipient_address_line1', `${name}, 12/B`)),
      );
    }
  });

  it('does not refuse text that only carries bidi or invisible characters: they are removed when drawn', () => {
    assert.doesNotThrow(() =>
      invoiceCheck(field('recipient_name', 'Asha\u202E Verma\u200B')),
    );
  });
});

describe('a snapshot that belongs to another invoice or payment', () => {
  it('refuses an invoice whose snapshot names another invoice', () => {
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({ snapshot: { invoice_id: 'inv-other' } }),
      ),
    );
  });

  it('refuses an invoice whose snapshot names another payment', () => {
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      invoiceCheck(
        sampleInvoiceSource({ snapshot: { payment_id: 'pay-other' } }),
      ),
    );
  });

  it('refuses a credit note whose original invoice has a snapshot of another invoice or payment', () => {
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ snapshot: { invoice_id: 'inv-other' } }),
      ),
    );
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ snapshot: { payment_id: 'pay-other' } }),
      ),
    );
  });
});

describe('a credit note and its invoice must agree on the payment', () => {
  it("refuses a credit note whose payment is not the invoice's payment", () => {
    refuses(DOCUMENT_ERROR.invoiceMismatch, () =>
      creditCheck(
        sampleCreditNoteSource({ creditNote: { payment_id: 'pay-other' } }),
      ),
    );
  });
});
