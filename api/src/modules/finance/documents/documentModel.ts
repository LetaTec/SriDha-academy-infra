import type { Row } from '../../../db/client.js';
import { stateForGstStateCode } from '../../payments/indianStates.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { toPaise } from './money.js';

// A document is assembled ONLY from stored rows (the invoice, its payment,
// the immutable tax snapshot, and for a credit note its refund and credit
// notes). Nothing is recomputed from today's tax configuration. Amounts are
// BigInt paise; see money.ts.

export type InvoiceSource = {
  invoice: Row;
  payment: Row;
  snapshot: Row | null;
};

export type CreditNoteSource = {
  creditNote: Row;
  invoice: Row | null;
  payment: Row | null;
  snapshot: Row | null;
  refund: Row | null;
  // Every credit note of the invoice up to and including this one, oldest
  // first (so a document never shows credits issued after it)
  credits: Row[];
};

export type Amounts = {
  taxable: bigint;
  cgst: bigint;
  sgst: bigint;
  igst: bigint;
  totalGst: bigint;
  total: bigint;
};

export type Rates = {
  cgstBasisPoints: number;
  sgstBasisPoints: number;
  igstBasisPoints: number;
};

export type SupplierModel = {
  legalName: string;
  gstin: string;
  stateCode: string;
  stateName: string | null;
  address: string;
};

export type RecipientModel = {
  customerType: string;
  name: string | null;
  email: string | null;
  mobile: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  pinCode: string | null;
  businessName: string | null;
  gstin: string | null;
  purchaseOrderReference: string | null;
};

export type PaymentEvidence = {
  id: string;
  status: string;
  provider: string;
  currency: string;
  amountPaise: bigint;
  providerPaymentId: string | null;
};

export type ItemModel = {
  description: string | null;
  quantity: bigint;
  unitPricePaise: bigint | null;
};

export type InvoiceDocumentModel = {
  kind: 'INVOICE';
  id: string;
  invoiceNumber: string;
  sequenceNumber: bigint;
  fiscalYear: string;
  status: string;
  issuedAt: string;
  timeOfSupply: string;
  paymentId: string;
  supplier: SupplierModel;
  recipient: RecipientModel;
  placeOfSupplyStateCode: string;
  placeOfSupplyStateName: string | null;
  supplyType: string;
  sacCode: string;
  item: ItemModel;
  amounts: Amounts;
  rates: Rates;
  payment: PaymentEvidence;
  // Row ids the snapshot and payment claim to belong to, for cross-checks
  snapshotPaymentId: string;
  snapshotInvoiceId: string | null;
};

export type RefundEvidence = {
  id: string;
  paymentId: string;
  status: string;
  amountPaise: bigint;
  providerRefundId: string | null;
  receipt: string | null;
  processedAt: string | null;
};

export type CreditNoteDocumentModel = {
  kind: 'CREDIT_NOTE';
  id: string;
  creditNoteNumber: string;
  sequenceNumber: bigint;
  fiscalYear: string;
  issuedAt: string;
  status: string;
  reason: string;
  invoiceId: string;
  paymentId: string;
  refundId: string;
  amounts: Amounts;
  rates: Rates;
  // The original invoice exactly as stored (its own amounts and rates)
  invoice: InvoiceDocumentModel;
  refund: RefundEvidence | null;
  // Credited by this and every earlier credit note of the invoice
  cumulative: Amounts;
  // The invoice total less everything credited so far (can be negative only
  // if the record is inconsistent; validation refuses that first)
  remainingPaise: bigint;
};

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

const required = (value: unknown, field: string): string => {
  const result = text(value);
  if (result === null) {
    throw new DocumentError(
      DOCUMENT_ERROR.recipientIncomplete,
      `${field} is missing`,
      { field },
    );
  }
  return result;
};

const toIso = (value: unknown, field: string): string => {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) {
    throw new DocumentError(
      DOCUMENT_ERROR.invalidNumber,
      `${field} is not a valid timestamp`,
      { field },
    );
  }
  return date.toISOString();
};

export const toBasisPoints = (value: unknown, field: string): number => {
  const bp = toPaise(value, field);
  if (bp > 1_000_000n) {
    throw new DocumentError(
      DOCUMENT_ERROR.invalidAmount,
      `${field} is not a plausible basis-point rate`,
      { field },
    );
  }
  return Number(bp);
};

const amountsOf = (row: Row, prefix = ''): Amounts => ({
  taxable: toPaise(row.taxable_amount_paise, `${prefix}taxable_amount_paise`),
  cgst: toPaise(row.cgst_paise, `${prefix}cgst_paise`),
  sgst: toPaise(row.sgst_paise, `${prefix}sgst_paise`),
  igst: toPaise(row.igst_paise, `${prefix}igst_paise`),
  totalGst: toPaise(row.total_gst_paise, `${prefix}total_gst_paise`),
  total: toPaise(row.total_amount_paise, `${prefix}total_amount_paise`),
});

const ratesOf = (row: Row, prefix = ''): Rates => ({
  cgstBasisPoints: toBasisPoints(
    row.cgst_rate_basis_points,
    `${prefix}cgst_rate_basis_points`,
  ),
  sgstBasisPoints: toBasisPoints(
    row.sgst_rate_basis_points,
    `${prefix}sgst_rate_basis_points`,
  ),
  igstBasisPoints: toBasisPoints(
    row.igst_rate_basis_points,
    `${prefix}igst_rate_basis_points`,
  ),
});

export const buildInvoiceModel = (
  source: InvoiceSource,
): InvoiceDocumentModel => {
  const { invoice, payment, snapshot } = source;
  if (!snapshot) {
    throw new DocumentError(
      DOCUMENT_ERROR.snapshotMissing,
      'The invoice has no tax snapshot to render from',
      { invoiceId: text(invoice.id) },
    );
  }
  const quantity = toPaise(payment.quantity ?? 1, 'payment.quantity');
  return {
    kind: 'INVOICE',
    id: required(invoice.id, 'invoice.id'),
    invoiceNumber: required(invoice.invoice_number, 'invoice_number'),
    sequenceNumber: toPaise(invoice.sequence_number, 'sequence_number'),
    fiscalYear: required(invoice.fiscal_year, 'fiscal_year'),
    status: required(invoice.status, 'invoice.status'),
    issuedAt: toIso(invoice.issued_at, 'issued_at'),
    timeOfSupply: toIso(invoice.time_of_supply, 'time_of_supply'),
    paymentId: required(invoice.payment_id, 'invoice.payment_id'),
    supplier: {
      legalName: required(snapshot.supplier_legal_name, 'supplier_legal_name'),
      gstin: required(snapshot.supplier_gstin, 'supplier_gstin'),
      stateCode: required(snapshot.supplier_state_code, 'supplier_state_code'),
      stateName: stateForGstStateCode(String(snapshot.supplier_state_code)),
      address: required(snapshot.supplier_address, 'supplier_address'),
    },
    recipient: {
      customerType: required(
        snapshot.recipient_customer_type,
        'recipient_customer_type',
      ),
      name: text(snapshot.recipient_name),
      email: text(snapshot.recipient_email),
      mobile: text(snapshot.recipient_mobile),
      addressLine1: text(snapshot.recipient_address_line1),
      addressLine2: text(snapshot.recipient_address_line2),
      city: text(snapshot.recipient_city),
      state: text(snapshot.recipient_state),
      stateCode: text(snapshot.recipient_state_code),
      pinCode: text(snapshot.recipient_pin_code),
      businessName: text(snapshot.recipient_business_name),
      gstin: text(snapshot.recipient_gstin),
      purchaseOrderReference: text(payment.purchase_order_reference),
    },
    placeOfSupplyStateCode: required(
      snapshot.place_of_supply_state_code,
      'place_of_supply_state_code',
    ),
    placeOfSupplyStateName: stateForGstStateCode(
      String(snapshot.place_of_supply_state_code),
    ),
    supplyType: required(snapshot.supply_type, 'supply_type'),
    sacCode: required(snapshot.sac_code, 'sac_code'),
    item: {
      description: text(payment.item_description),
      quantity,
      unitPricePaise:
        payment.unit_price_paise === null ||
        payment.unit_price_paise === undefined
          ? null
          : toPaise(payment.unit_price_paise, 'payment.unit_price_paise'),
    },
    amounts: amountsOf(snapshot),
    rates: ratesOf(snapshot),
    payment: {
      id: required(payment.id, 'payment.id'),
      status: required(payment.status, 'payment.status'),
      provider: required(payment.provider, 'payment.provider'),
      currency: required(payment.currency, 'payment.currency'),
      amountPaise: toPaise(payment.amount_paise, 'payment.amount_paise'),
      providerPaymentId: text(payment.provider_payment_id),
    },
    snapshotPaymentId: required(snapshot.payment_id, 'snapshot.payment_id'),
    snapshotInvoiceId: text(snapshot.invoice_id),
  };
};

const sumAmounts = (rows: Row[]): Amounts =>
  rows.reduce<Amounts>(
    (sum, row) => {
      const next = amountsOf(row, 'credit.');
      return {
        taxable: sum.taxable + next.taxable,
        cgst: sum.cgst + next.cgst,
        sgst: sum.sgst + next.sgst,
        igst: sum.igst + next.igst,
        totalGst: sum.totalGst + next.totalGst,
        total: sum.total + next.total,
      };
    },
    { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n, totalGst: 0n, total: 0n },
  );

export const buildCreditNoteModel = (
  source: CreditNoteSource,
): CreditNoteDocumentModel => {
  const { creditNote, invoice, payment, snapshot, refund, credits } = source;
  if (!invoice || !payment) {
    throw new DocumentError(
      DOCUMENT_ERROR.invoiceMismatch,
      "The credit note's invoice or payment is missing",
      { creditNoteId: text(creditNote.id) },
    );
  }
  const invoiceModel = buildInvoiceModel({ invoice, payment, snapshot });
  const cumulative = sumAmounts(credits);
  return {
    kind: 'CREDIT_NOTE',
    id: required(creditNote.id, 'credit_note.id'),
    creditNoteNumber: required(
      creditNote.credit_note_number,
      'credit_note_number',
    ),
    sequenceNumber: toPaise(creditNote.sequence_number, 'sequence_number'),
    fiscalYear: required(creditNote.fiscal_year, 'credit_note.fiscal_year'),
    issuedAt: toIso(creditNote.issued_at, 'credit_note.issued_at'),
    status: required(creditNote.status, 'credit_note.status'),
    reason: required(creditNote.reason, 'credit_note.reason'),
    invoiceId: required(creditNote.invoice_id, 'credit_note.invoice_id'),
    paymentId: required(creditNote.payment_id, 'credit_note.payment_id'),
    refundId: required(creditNote.refund_id, 'credit_note.refund_id'),
    amounts: amountsOf(creditNote),
    rates: ratesOf(creditNote),
    invoice: invoiceModel,
    refund: refund
      ? {
          id: required(refund.id, 'refund.id'),
          paymentId: required(refund.payment_id, 'refund.payment_id'),
          status: required(refund.status, 'refund.status'),
          amountPaise: toPaise(refund.amount_paise, 'refund.amount_paise'),
          providerRefundId: text(refund.provider_refund_id),
          receipt: text(refund.receipt),
          processedAt: refund.processed_at
            ? toIso(refund.processed_at, 'refund.processed_at')
            : null,
        }
      : null,
    cumulative,
    remainingPaise: invoiceModel.amounts.total - cumulative.total,
  };
};
