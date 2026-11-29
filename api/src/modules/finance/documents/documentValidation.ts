import { stateForGstStateCode } from '../../payments/indianStates.js';
import { deriveIndianFiscalYear } from '../invoices/invoices.repository.js';
import {
  DOCUMENT_ERROR,
  DocumentError,
  type DocumentErrorCode,
} from './documentError.js';
import type {
  Amounts,
  CreditNoteDocumentModel,
  InvoiceDocumentModel,
} from './documentModel.js';
import { assertTextSupported } from './documentText.js';

// Everything that must be true of the stored records before a document may
// be drawn from them. Any failure refuses the document (nothing is stored).
// Pure: no database, no clock, no configuration.

// Text limits keep layout bounded; the checkout schemas allow far less
export const TEXT_LIMITS = {
  short: 200,
  address: 300,
  supplierAddress: 500,
  itemDescription: 1000,
} as const;

const fail = (
  code: DocumentErrorCode,
  message: string,
  details: Record<string, unknown> = {},
): never => {
  throw new DocumentError(code, message, details);
};

const FISCAL_YEAR = /^(\d{2})-(\d{2})$/;

const fiscalYearIsValid = (fiscalYear: string): boolean => {
  const match = FISCAL_YEAR.exec(fiscalYear);
  return !!match && (Number(match[1]) + 1) % 100 === Number(match[2]);
};

const checkSums = (amounts: Amounts, label: string): void => {
  if (amounts.cgst + amounts.sgst + amounts.igst !== amounts.totalGst) {
    fail(
      DOCUMENT_ERROR.gstComponentMismatch,
      `${label}: total GST is not CGST + SGST + IGST`,
      { label },
    );
  }
  if (amounts.taxable + amounts.totalGst !== amounts.total) {
    fail(
      DOCUMENT_ERROR.totalMismatch,
      `${label}: total is not taxable value + GST`,
      { label },
    );
  }
};

const checkText = (
  value: string | null,
  field: string,
  limit: number,
): void => {
  if (value !== null && value.length > limit) {
    fail(
      DOCUMENT_ERROR.textTooLong,
      `${field} is longer than ${limit} characters`,
      { field, limit },
    );
  }
  // A character no font draws would otherwise have to be replaced; the
  // document is refused instead (see documentText.ts)
  if (value !== null) assertTextSupported(value, field);
};

const blank = (value: string | null): boolean =>
  value === null || value.trim().length === 0;

export const validateInvoiceModel = (model: InvoiceDocumentModel): void => {
  if (model.status !== 'ISSUED') {
    fail(
      DOCUMENT_ERROR.invoiceStatusInvalid,
      'Only an ISSUED invoice has a document',
      { status: model.status },
    );
  }

  const number = /^INV\/(\d{2}-\d{2})\/(\d{6})$/.exec(model.invoiceNumber);
  if (!number || !fiscalYearIsValid(number[1])) {
    fail(DOCUMENT_ERROR.invalidNumber, 'The invoice number is malformed');
  }
  if (Number(number![2]) !== Number(model.sequenceNumber)) {
    fail(
      DOCUMENT_ERROR.invalidNumber,
      'The invoice number and sequence differ',
    );
  }
  if (
    model.fiscalYear !== number![1] ||
    model.fiscalYear !== deriveIndianFiscalYear(new Date(model.issuedAt))
  ) {
    fail(
      DOCUMENT_ERROR.fiscalYearMismatch,
      'The fiscal year does not match the invoice number and issue date',
    );
  }

  checkSums(model.amounts, 'invoice');

  // The payment
  if (
    model.payment.id !== model.paymentId ||
    model.snapshotPaymentId !== model.paymentId
  ) {
    fail(
      DOCUMENT_ERROR.invoiceMismatch,
      'The invoice, payment and snapshot do not belong together',
    );
  }
  if (model.snapshotInvoiceId !== model.id) {
    fail(
      DOCUMENT_ERROR.invoiceMismatch,
      'The snapshot belongs to another invoice',
    );
  }
  if (model.payment.provider === 'TEST') {
    fail(DOCUMENT_ERROR.paymentIsTest, 'A TEST payment has no tax document');
  }
  if (model.payment.status !== 'PAID') {
    fail(DOCUMENT_ERROR.paymentNotPaid, 'The payment is not PAID', {
      status: model.payment.status,
    });
  }
  if (model.payment.currency !== 'INR') {
    fail(DOCUMENT_ERROR.currencyNotInr, 'The payment is not in INR', {
      currency: model.payment.currency,
    });
  }
  if (model.payment.amountPaise !== model.amounts.total) {
    fail(
      DOCUMENT_ERROR.invoiceTotalMismatch,
      'The invoice total differs from the amount the payment collected',
    );
  }

  // The item line
  if (
    model.item.unitPricePaise !== null &&
    model.item.unitPricePaise * model.item.quantity !== model.amounts.taxable
  ) {
    fail(
      DOCUMENT_ERROR.totalMismatch,
      'Unit price times quantity is not the taxable value',
    );
  }

  // Parties
  if (
    model.supplier.stateName === null ||
    model.placeOfSupplyStateName === null
  ) {
    fail(
      DOCUMENT_ERROR.recipientIncomplete,
      'The supplier state or place of supply is not a known GST state code',
    );
  }
  // Tax by supply type
  const { amounts, rates } = model;
  if (model.supplyType === 'INTRA_STATE') {
    if (
      amounts.igst !== 0n ||
      rates.igstBasisPoints !== 0 ||
      model.placeOfSupplyStateCode !== model.supplier.stateCode
    ) {
      fail(
        DOCUMENT_ERROR.supplyTypeMismatch,
        'An intra-state supply cannot carry IGST or a place of supply outside the supplier state',
      );
    }
  } else if (model.supplyType === 'INTER_STATE') {
    if (
      amounts.cgst !== 0n ||
      amounts.sgst !== 0n ||
      rates.cgstBasisPoints !== 0 ||
      rates.sgstBasisPoints !== 0 ||
      model.placeOfSupplyStateCode === model.supplier.stateCode
    ) {
      fail(
        DOCUMENT_ERROR.supplyTypeMismatch,
        'An inter-state supply cannot carry CGST or SGST or a place of supply in the supplier state',
      );
    }
  } else {
    fail(DOCUMENT_ERROR.supplyTypeMismatch, 'The supply type is unknown');
  }

  const r = model.recipient;
  const requiredFields: Array<[string, string | null]> = [
    ['recipient_name', r.name],
    ['recipient_email', r.email],
    ['recipient_mobile', r.mobile],
    ['recipient_address_line1', r.addressLine1],
    ['recipient_city', r.city],
    ['recipient_state', r.state],
    ['recipient_state_code', r.stateCode],
    ['recipient_pin_code', r.pinCode],
  ];
  for (const [field, value] of requiredFields) {
    if (blank(value)) {
      fail(DOCUMENT_ERROR.recipientIncomplete, `${field} is missing`, {
        field,
      });
    }
  }
  if (r.customerType === 'BUSINESS') {
    if (blank(r.businessName) || blank(r.gstin)) {
      fail(
        DOCUMENT_ERROR.recipientIncomplete,
        'A business recipient needs a business name and a GSTIN',
      );
    }
  } else if (r.customerType !== 'INDIVIDUAL') {
    fail(DOCUMENT_ERROR.recipientIncomplete, 'The customer type is unknown');
  }
  if (r.stateCode !== null && stateForGstStateCode(r.stateCode) !== r.state) {
    fail(
      DOCUMENT_ERROR.recipientIncomplete,
      'The recipient state name and state code disagree',
    );
  }
  if (
    r.stateCode !== model.placeOfSupplyStateCode &&
    r.customerType === 'INDIVIDUAL'
  ) {
    fail(
      DOCUMENT_ERROR.supplyTypeMismatch,
      "The place of supply differs from the individual recipient's state",
    );
  }

  checkText(
    model.supplier.legalName,
    'supplier_legal_name',
    TEXT_LIMITS.short * 2,
  );
  checkText(
    model.supplier.address,
    'supplier_address',
    TEXT_LIMITS.supplierAddress,
  );
  checkText(r.name, 'recipient_name', TEXT_LIMITS.short);
  checkText(r.email, 'recipient_email', TEXT_LIMITS.short);
  checkText(r.mobile, 'recipient_mobile', TEXT_LIMITS.short);
  checkText(r.addressLine1, 'recipient_address_line1', TEXT_LIMITS.address);
  checkText(r.addressLine2, 'recipient_address_line2', TEXT_LIMITS.address);
  checkText(r.city, 'recipient_city', TEXT_LIMITS.short);
  checkText(r.state, 'recipient_state', TEXT_LIMITS.short);
  checkText(r.pinCode, 'recipient_pin_code', TEXT_LIMITS.short);
  checkText(r.businessName, 'recipient_business_name', TEXT_LIMITS.short);
  checkText(r.gstin, 'recipient_gstin', TEXT_LIMITS.short);
  checkText(
    r.purchaseOrderReference,
    'purchase_order_reference',
    TEXT_LIMITS.short,
  );
  checkText(
    model.item.description,
    'item_description',
    TEXT_LIMITS.itemDescription,
  );
  checkText(
    model.payment.providerPaymentId,
    'provider_payment_id',
    TEXT_LIMITS.short,
  );
};

export const validateCreditNoteModel = (
  model: CreditNoteDocumentModel,
): void => {
  const invoice = model.invoice;

  // The original invoice must itself be a sound record
  if (model.invoiceId !== invoice.id || model.paymentId !== invoice.paymentId) {
    fail(
      DOCUMENT_ERROR.invoiceMismatch,
      'The credit note does not belong to the invoice and payment it references',
    );
  }
  validateInvoiceModel(invoice);

  if (model.status !== 'ISSUED') {
    fail(
      DOCUMENT_ERROR.invoiceStatusInvalid,
      'Only an ISSUED credit note has a document',
    );
  }
  const number = /^CN\/(\d{2}-\d{2})\/(\d{6})$/.exec(model.creditNoteNumber);
  if (!number || !fiscalYearIsValid(number[1])) {
    fail(DOCUMENT_ERROR.invalidNumber, 'The credit note number is malformed');
  }
  if (Number(number![2]) !== Number(model.sequenceNumber)) {
    fail(
      DOCUMENT_ERROR.invalidNumber,
      'The credit note number and sequence differ',
    );
  }
  if (model.fiscalYear !== number![1]) {
    fail(
      DOCUMENT_ERROR.fiscalYearMismatch,
      'The fiscal year does not match the credit note number',
    );
  }

  checkSums(model.amounts, 'credit note');
  if (model.amounts.total === 0n) {
    fail(DOCUMENT_ERROR.invalidAmount, 'A credit note credits something');
  }

  // The refund
  const refund = model.refund;
  if (
    !refund ||
    refund.id !== model.refundId ||
    refund.paymentId !== model.paymentId
  ) {
    fail(
      DOCUMENT_ERROR.refundPaymentMismatch,
      'The refund is missing or belongs to another payment',
    );
  }
  if (refund!.status !== 'PROCESSED') {
    fail(DOCUMENT_ERROR.refundNotProcessed, 'The refund is not PROCESSED', {
      status: refund!.status,
    });
  }
  if (refund!.amountPaise !== model.amounts.total) {
    fail(
      DOCUMENT_ERROR.creditTotalMismatch,
      'The credit total differs from the refund amount',
    );
  }

  // Against the invoice
  const a = model.rates;
  const b = invoice.rates;
  if (
    a.cgstBasisPoints !== b.cgstBasisPoints ||
    a.sgstBasisPoints !== b.sgstBasisPoints ||
    a.igstBasisPoints !== b.igstBasisPoints
  ) {
    fail(
      DOCUMENT_ERROR.ratesMismatch,
      'The credit note rates differ from the invoice rates',
    );
  }
  const c = model.cumulative;
  const i = invoice.amounts;
  if (
    c.taxable > i.taxable ||
    c.cgst > i.cgst ||
    c.sgst > i.sgst ||
    c.igst > i.igst ||
    c.total > i.total
  ) {
    fail(
      DOCUMENT_ERROR.creditExceedsInvoice,
      'Credit notes together exceed the invoice amount or a tax component',
    );
  }
  checkText(refund!.providerRefundId, 'provider_refund_id', TEXT_LIMITS.short);
  checkText(refund!.receipt, 'refund_receipt', TEXT_LIMITS.short);
};
