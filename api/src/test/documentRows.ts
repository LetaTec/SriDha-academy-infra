import type { Row } from '../db/client.js';
import type {
  CreditNoteSource,
  InvoiceSource,
} from '../modules/finance/documents/documentModel.js';

// Hand-made stored rows shaped as the database returns them (BIGINT as a
// string, timestamps as Date), for tests of document assembly and
// validation that need an inconsistent record the database would never
// allow. Nothing here is a real customer.

const at = (iso: string) => new Date(iso);

export const sampleInvoiceSource = (
  overrides: {
    invoice?: Row;
    payment?: Row;
    snapshot?: Row | null;
  } = {},
): InvoiceSource => ({
  invoice: {
    id: 'inv-1',
    invoice_number: 'INV/26-27/000001',
    payment_id: 'pay-1',
    fiscal_year: '26-27',
    sequence_number: '1',
    time_of_supply: at('2026-11-20T04:30:00Z'),
    issued_at: at('2026-11-20T05:00:00Z'),
    status: 'ISSUED',
    ...overrides.invoice,
  },
  payment: {
    id: 'pay-1',
    status: 'PAID',
    provider: 'RAZORPAY',
    currency: 'INR',
    amount_paise: 1_180_000,
    provider_payment_id: 'pay_SAMPLE0001',
    item_description: 'Learn GST for Class 11',
    unit_price_paise: 1_000_000,
    quantity: 1,
    ...overrides.payment,
  },
  snapshot:
    overrides.snapshot === null
      ? null
      : {
          id: 'snap-1',
          payment_id: 'pay-1',
          invoice_id: 'inv-1',
          supplier_legal_name: 'LETATEC AI TECHNOLOGIES PRIVATE LIMITED',
          supplier_gstin: '08AAGCL9166P1ZL',
          supplier_state_code: '08',
          supplier_address: 'LG32, Jaipur Electronics Market, Jaipur',
          recipient_name: 'Asha Verma',
          recipient_email: 'asha.verma@example.com',
          recipient_mobile: '+91 98290 11122',
          recipient_customer_type: 'INDIVIDUAL',
          recipient_address_line1: '12 Bapu Bazaar',
          recipient_address_line2: null,
          recipient_city: 'Jaipur',
          recipient_state: 'Rajasthan',
          recipient_state_code: '08',
          recipient_pin_code: '302003',
          recipient_business_name: null,
          recipient_gstin: null,
          recipient_gstin_state_code: null,
          place_of_supply_state_code: '08',
          supply_type: 'INTRA_STATE',
          sac_code: '999293',
          taxable_amount_paise: '1000000',
          gst_rate_basis_points: 1800,
          cgst_rate_basis_points: 900,
          cgst_paise: '90000',
          sgst_rate_basis_points: 900,
          sgst_paise: '90000',
          igst_rate_basis_points: 0,
          igst_paise: '0',
          total_gst_paise: '180000',
          total_amount_paise: '1180000',
          ...overrides.snapshot,
        },
});

export const sampleCreditNoteSource = (
  overrides: {
    creditNote?: Row;
    invoice?: Row | null;
    payment?: Row | null;
    snapshot?: Row | null;
    refund?: Row | null;
    credits?: Row[];
  } = {},
): CreditNoteSource => {
  const base = sampleInvoiceSource();
  const creditNote: Row = {
    id: 'cn-1',
    credit_note_number: 'CN/26-27/000001',
    invoice_id: 'inv-1',
    payment_id: 'pay-1',
    refund_id: 'rf-1',
    fiscal_year: '26-27',
    sequence_number: '1',
    issued_at: at('2026-11-25T06:00:00Z'),
    status: 'ISSUED',
    taxable_amount_paise: '250000',
    cgst_paise: '22500',
    sgst_paise: '22500',
    igst_paise: '0',
    total_gst_paise: '45000',
    total_amount_paise: '295000',
    cgst_rate_basis_points: 900,
    sgst_rate_basis_points: 900,
    igst_rate_basis_points: 0,
    reason: 'REFUND_PROCESSED',
    ...overrides.creditNote,
  };
  return {
    creditNote,
    invoice:
      overrides.invoice === null
        ? null
        : { ...base.invoice, ...overrides.invoice },
    payment:
      overrides.payment === null
        ? null
        : { ...base.payment, ...overrides.payment },
    snapshot:
      overrides.snapshot === null
        ? null
        : { ...(base.snapshot as Row), ...overrides.snapshot },
    refund:
      overrides.refund === null
        ? null
        : {
            id: 'rf-1',
            payment_id: 'pay-1',
            status: 'PROCESSED',
            amount_paise: 295_000,
            provider_refund_id: 'rfnd_SAMPLE0001',
            receipt: 'rcpt_SAMPLE0001',
            processed_at: at('2026-11-25T05:30:00Z'),
            ...overrides.refund,
          },
    credits: overrides.credits ?? [creditNote],
  };
};
