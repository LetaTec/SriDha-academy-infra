// Why a document could not be produced. Nothing is stored when one is
// thrown; a document is only ever produced from consistent stored records.
export const DOCUMENT_ERROR = {
  invoiceNotFound: 'DOCUMENT_INVOICE_NOT_FOUND',
  creditNoteNotFound: 'DOCUMENT_CREDIT_NOTE_NOT_FOUND',
  snapshotMissing: 'DOCUMENT_SNAPSHOT_MISSING',
  paymentNotPaid: 'DOCUMENT_PAYMENT_NOT_PAID',
  paymentIsTest: 'DOCUMENT_PAYMENT_IS_TEST',
  currencyNotInr: 'DOCUMENT_CURRENCY_NOT_INR',
  invalidAmount: 'DOCUMENT_INVALID_AMOUNT',
  totalMismatch: 'DOCUMENT_TOTAL_MISMATCH',
  gstComponentMismatch: 'DOCUMENT_GST_COMPONENT_MISMATCH',
  supplyTypeMismatch: 'DOCUMENT_SUPPLY_TYPE_MISMATCH',
  invoiceTotalMismatch: 'DOCUMENT_INVOICE_TOTAL_MISMATCH',
  invalidNumber: 'DOCUMENT_INVALID_NUMBER',
  fiscalYearMismatch: 'DOCUMENT_FISCAL_YEAR_MISMATCH',
  recipientIncomplete: 'DOCUMENT_RECIPIENT_INCOMPLETE',
  textTooLong: 'DOCUMENT_TEXT_TOO_LONG',
  unsupportedCharacters: 'DOCUMENT_UNSUPPORTED_CHARACTERS',
  invoiceStatusInvalid: 'DOCUMENT_INVOICE_STATUS_INVALID',
  refundNotProcessed: 'DOCUMENT_REFUND_NOT_PROCESSED',
  refundPaymentMismatch: 'DOCUMENT_REFUND_PAYMENT_MISMATCH',
  creditTotalMismatch: 'DOCUMENT_CREDIT_TOTAL_MISMATCH',
  ratesMismatch: 'DOCUMENT_RATES_MISMATCH',
  creditExceedsInvoice: 'DOCUMENT_CREDIT_EXCEEDS_INVOICE',
  invoiceMismatch: 'DOCUMENT_INVOICE_MISMATCH',
  legalDetailsIncomplete: 'DOCUMENT_LEGAL_DETAILS_INCOMPLETE',
  notIssueOutput: 'DOCUMENT_NOT_ISSUE_OUTPUT',
  storedDocumentInvalid: 'DOCUMENT_STORED_INVALID',
  storageFailed: 'DOCUMENT_STORAGE_FAILED',
} as const;

export type DocumentErrorCode =
  (typeof DOCUMENT_ERROR)[keyof typeof DOCUMENT_ERROR];

export class DocumentError extends Error {
  readonly code: DocumentErrorCode;
  // Field names or numbers only; never customer text, so it is safe to log
  readonly details: Record<string, unknown>;

  constructor(
    code: DocumentErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'DocumentError';
    this.code = code;
    this.details = details;
  }
}
