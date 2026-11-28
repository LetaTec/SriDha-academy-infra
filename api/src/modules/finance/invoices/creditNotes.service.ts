import { randomUUID } from 'node:crypto';

import type { AppContext } from '../../../app/context.js';
import type {
  CreditNote,
  CreditNoteDiscrepanciesResponse,
} from '../../../contracts/finance.js';
import { transaction, type DatabaseClient } from '../../../db/client.js';
import { logger } from '../../../logging/logger.js';
import { toIsoTimestamp } from './invoices.repository.js';
import {
  calculateCreditNoteTax,
  CREDIT_NOTE_ROUNDING_POLICY,
} from '../gst/gst.creditNote.js';
import { AUDIT_ACTION, recordAudit } from '../audit.service.js';
import { findInvoiceByPaymentId } from './invoices.repository.js';
import {
  allocateCreditNoteNumber,
  clearCreditNoteFailure,
  countCreditNoteMismatches,
  countDeferredCreditNotes,
  countMissingCreditNotes,
  findCreditNoteByRefundId,
  insertCreditNote,
  listCreditNoteMismatches,
  listFullyCreditedInvoices,
  listMissingCreditNotes,
  listRefundIdsAwaitingCreditNote,
  recordCreditNoteFailure,
  sumCreditNotesForInvoice,
} from './creditNotes.repository.js';
import {
  getInvoicingActivation,
  lockApprovalsForIssuance,
} from './invoicing.activation.js';
import type { TaxConfigurationApproval } from './invoices.repository.js';
import { findTaxSnapshotByPaymentId } from './taxSnapshots.repository.js';
import {
  findRefundById,
  lockRefundWithPayment,
} from '../../payments/payments.repository.js';

// Which date decides the financial year of a credit note's number:
// the day it is issued (the same basis invoices use), or the day the refund
// was processed. Owner and CA decision pending; the default matches invoices.
export type CreditNoteFiscalYearBasis = 'ISSUE_DATE' | 'REFUND_DATE';
export const CREDIT_NOTE_FISCAL_YEAR_BASIS: CreditNoteFiscalYearBasis =
  'ISSUE_DATE';

export const creditNoteFiscalYearDate = (
  basis: CreditNoteFiscalYearBasis,
  dates: { now: Date; refundAt: Date | null },
): Date =>
  basis === 'REFUND_DATE' ? (dates.refundAt ?? dates.now) : dates.now;

export const CREDIT_NOTE_REASON = 'REFUND_PROCESSED';

// Why nothing was issued without anything being wrong
export const CREDIT_NOTE_SKIPPED = {
  // The payment has no invoice (it was refunded before invoicing, or never
  // invoiced): there is nothing to credit
  noInvoice: 'NO_INVOICE',
  testPayment: 'TEST_PAYMENT',
  refundNotProcessed: 'REFUND_NOT_PROCESSED',
} as const;
export type CreditNoteSkipReason =
  (typeof CREDIT_NOTE_SKIPPED)[keyof typeof CREDIT_NOTE_SKIPPED];

// What stops a credit note and needs the issue fixed or looked at
export const CREDIT_NOTE_ERROR = {
  refundNotFound: 'REFUND_NOT_FOUND',
  approvalChanged: 'APPROVAL_CHANGED',
  invoiceWithoutSnapshot: 'INVOICE_WITHOUT_SNAPSHOT',
  calculationFailed: 'CREDIT_CALCULATION_FAILED',
} as const;
export type CreditNoteErrorReason =
  (typeof CREDIT_NOTE_ERROR)[keyof typeof CREDIT_NOTE_ERROR];

export class CreditNoteError extends Error {
  readonly reason: CreditNoteErrorReason;
  readonly details?: Record<string, unknown>;

  constructor(
    reason: CreditNoteErrorReason,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CreditNoteError';
    this.reason = reason;
    this.details = details;
  }
}

export type IssueCreditNoteResult =
  | { created: boolean; creditNote: CreditNote; skipped: null }
  | { created: false; creditNote: null; skipped: CreditNoteSkipReason };

export type IssueCreditNoteOptions = {
  fiscalYearBasis?: CreditNoteFiscalYearBasis;
};

const skip = (reason: CreditNoteSkipReason): IssueCreditNoteResult => ({
  created: false,
  creditNote: null,
  skipped: reason,
});

/**
 * Issues the credit note for one processed refund, inside the caller's
 * transaction (number, credit note and audit entry commit or roll back
 * together). Lock order is the one invoice issuance and refunds use, so the
 * three cannot deadlock: the shared approval lock, then the payment row,
 * then the refund row, then the credit note number, then the insert.
 *
 * Idempotent: a refund that already has its credit note returns it. Never
 * calls a payment gateway, and never touches the invoice.
 */
export const issueCreditNoteForRefund = async (
  tx: DatabaseClient,
  params: {
    refundId: string;
    now: Date;
    approval: TaxConfigurationApproval;
    fiscalYearBasis?: CreditNoteFiscalYearBasis;
  },
): Promise<IssueCreditNoteResult> => {
  const { refundId, now, approval } = params;
  const basis = params.fiscalYearBasis ?? CREDIT_NOTE_FISCAL_YEAR_BASIS;

  await lockApprovalsForIssuance(tx);
  const current = await getInvoicingActivation(
    tx,
    { invoicingEnabled: true },
    now,
  );
  if (!current.active || current.approval.id !== approval.id) {
    throw new CreditNoteError(
      CREDIT_NOTE_ERROR.approvalChanged,
      'The tax configuration approval changed; credit notes stop until the job reads it again',
    );
  }

  // The payment is known from the refund (read without a lock); then the
  // payment row is locked first and the refund row after it
  const known = await findRefundById(tx, refundId);
  if (!known) {
    throw new CreditNoteError(
      CREDIT_NOTE_ERROR.refundNotFound,
      `Refund ${refundId} does not exist`,
    );
  }
  const paymentId = String(known.payment_id);
  const refund = await lockRefundWithPayment(tx, paymentId, refundId);
  if (!refund) {
    throw new CreditNoteError(
      CREDIT_NOTE_ERROR.refundNotFound,
      `Refund ${refundId} does not exist`,
    );
  }

  const existing = await findCreditNoteByRefundId(tx, refundId);
  if (existing) {
    return { created: false, creditNote: existing, skipped: null };
  }
  if (refund.status !== 'PROCESSED') {
    return skip(CREDIT_NOTE_SKIPPED.refundNotProcessed);
  }
  if (refund.provider === 'TEST') {
    return skip(CREDIT_NOTE_SKIPPED.testPayment);
  }

  const invoice = await findInvoiceByPaymentId(tx, paymentId);
  if (!invoice) {
    return skip(CREDIT_NOTE_SKIPPED.noInvoice);
  }
  const snapshot = await findTaxSnapshotByPaymentId(tx, paymentId);
  if (!snapshot) {
    throw new CreditNoteError(
      CREDIT_NOTE_ERROR.invoiceWithoutSnapshot,
      `Invoice ${invoice.invoiceNumber} has no tax snapshot to credit against`,
    );
  }

  const refundAmountPaise = Number(refund.amount_paise);
  const creditedSoFar = await sumCreditNotesForInvoice(tx, invoice.id);
  let tax;
  try {
    tax = calculateCreditNoteTax({
      snapshot,
      creditedSoFar,
      refundAmountPaise,
    });
  } catch (error) {
    throw new CreditNoteError(
      CREDIT_NOTE_ERROR.calculationFailed,
      error instanceof Error ? error.message : String(error),
      {
        refundId,
        invoiceNumber: invoice.invoiceNumber,
        ...(error instanceof Error && 'code' in error
          ? { code: String(error.code) }
          : {}),
      },
    );
  }

  const refundAt = refund.processed_at
    ? new Date(toIsoTimestamp(refund.processed_at))
    : null;
  const allocation = await allocateCreditNoteNumber(
    tx,
    creditNoteFiscalYearDate(basis, { now, refundAt }),
  );
  const nowIso = now.toISOString();
  const note: CreditNote = {
    id: randomUUID(),
    creditNoteNumber: allocation.creditNoteNumber,
    invoiceId: invoice.id,
    paymentId,
    refundId,
    fiscalYear: allocation.fiscalYear,
    sequenceNumber: allocation.sequenceNumber,
    issuedAt: nowIso,
    status: 'ISSUED',
    ...tax,
    cgstRateBasisPoints: snapshot.cgstRateBasisPoints,
    sgstRateBasisPoints: snapshot.sgstRateBasisPoints,
    igstRateBasisPoints: snapshot.igstRateBasisPoints,
    calculationVersion: snapshot.calculationVersion,
    roundingPolicy: CREDIT_NOTE_ROUNDING_POLICY,
    reason: CREDIT_NOTE_REASON,
    createdAt: nowIso,
  };
  const { createdAt: _createdAt, status: _status, ...fields } = note;
  await insertCreditNote(tx, { ...fields, timestamp: nowIso });

  await recordAudit(tx, {
    actor: null,
    action: AUDIT_ACTION.creditNoteIssued,
    entityType: 'CREDIT_NOTE',
    entityId: note.id,
    details: {
      creditNoteNumber: note.creditNoteNumber,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      paymentId,
      refundId,
      taxableAmountPaise: note.taxableAmountPaise,
      cgstPaise: note.cgstPaise,
      sgstPaise: note.sgstPaise,
      igstPaise: note.igstPaise,
      totalGstPaise: note.totalGstPaise,
      totalAmountPaise: note.totalAmountPaise,
      fiscalYearBasis: basis,
    },
    at: now,
  });

  return { created: true, creditNote: note, skipped: null };
};

// Issues one refund's credit note in a transaction of its own
export const issueCreditNote = (
  context: Pick<AppContext, 'db' | 'now'>,
  approval: TaxConfigurationApproval,
  refundId: string,
  options: IssueCreditNoteOptions = {},
): Promise<IssueCreditNoteResult> =>
  transaction(context.db, tx =>
    issueCreditNoteForRefund(tx, {
      refundId,
      now: context.now(),
      approval,
      fiscalYearBasis: options.fiscalYearBasis,
    }),
  );

export type CreditNoteReconciliationResult = {
  active: boolean;
  inactiveReason: string | null;
  // Credit notes issued by this run
  processed: number;
  // Refunds that were not creditable after all (not an error)
  skipped: number;
  failed: number;
  // Refunds waiting to retry after failed attempts
  deferred: number;
};

const RECONCILIATION_BATCH = 50;
// The same backoff as invoice issuance: 1h, 2h, 4h ... 24h at most
const RETRY_BASE_HOURS = 1;
const RETRY_MAX_HOURS = 24;

/**
 * Issues the credit notes that are due: PROCESSED refunds (including one a
 * recorded failure was overridden by) of invoiced payments with no credit
 * note. Each refund is its own transaction; a failing refund backs off and
 * the others go first. Does nothing until invoicing is active, and loses
 * nothing: once it is, the refunds that waited are credited.
 */
export const reconcileMissingCreditNotes = async (
  context: Pick<AppContext, 'db' | 'now' | 'config'>,
  options: { limit?: number; fiscalYearBasis?: CreditNoteFiscalYearBasis } = {},
): Promise<CreditNoteReconciliationResult> => {
  const activation = await getInvoicingActivation(
    context.db,
    context.config,
    context.now(),
  );
  const nowIso = context.now().toISOString();
  let processed = 0;
  let skipped = 0;
  let failed = 0;

  if (activation.active) {
    const refundIds = await listRefundIdsAwaitingCreditNote(context.db, {
      now: nowIso,
      limit: options.limit ?? RECONCILIATION_BATCH,
    });
    for (const refundId of refundIds) {
      try {
        const result = await issueCreditNote(
          context,
          activation.approval,
          refundId,
          { fiscalYearBasis: options.fiscalYearBasis },
        );
        await clearCreditNoteFailure(context.db, refundId);
        if (result.created) processed++;
        else if (result.skipped) skipped++;
      } catch (error) {
        failed++;
        const reason = error instanceof CreditNoteError ? error.reason : null;
        const message = error instanceof Error ? error.message : String(error);
        await recordCreditNoteFailure(context.db, {
          refundId,
          reason,
          error: message.slice(0, 500),
          at: nowIso,
          baseDelayHours: RETRY_BASE_HOURS,
          maxDelayHours: RETRY_MAX_HOURS,
        });
        logger.error('credit_notes.reconciliation_failed', {
          refundId,
          reason: reason ?? undefined,
          error: message,
        });
        if (reason === CREDIT_NOTE_ERROR.approvalChanged) break;
      }
    }
  }

  return {
    active: activation.active,
    inactiveReason: activation.active ? null : activation.reason,
    processed,
    skipped,
    failed,
    deferred: await countDeferredCreditNotes(context.db, nowIso),
  };
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * Read-only reconciliation of credit notes against invoices and refunds.
 * Reports; never repairs. Nothing here writes.
 */
export const listCreditNoteDiscrepancies = async (
  db: DatabaseClient,
  now: Date,
  page: { limit: number; offset: number },
): Promise<CreditNoteDiscrepanciesResponse> => {
  const [missingRows, mismatchRows, fullRows, missingCount, mismatchCount] =
    await Promise.all([
      listMissingCreditNotes(db, page),
      listCreditNoteMismatches(db, page),
      listFullyCreditedInvoices(db, page),
      countMissingCreditNotes(db),
      countCreditNoteMismatches(db),
    ]);

  return {
    generatedAt: now.toISOString(),
    unresolvedCount: missingCount + mismatchCount,
    missingCreditNotes: missingRows.map(row => {
      const processedAt = row.processed_at
        ? toIsoTimestamp(row.processed_at)
        : null;
      return {
        refundId: String(row.refund_id),
        paymentId: String(row.payment_id),
        invoiceNumber: String(row.invoice_number),
        amountPaise: Number(row.amount_paise),
        processedAt,
        ageHours: processedAt
          ? Math.max(
              0,
              Math.floor(
                (now.getTime() - new Date(processedAt).getTime()) / HOUR_MS,
              ),
            )
          : 0,
        failedAttempts: Number(row.attempts ?? 0),
        lastError: row.last_error ? String(row.last_error) : null,
      };
    }),
    mismatches: mismatchRows.map(row => {
      const credited = {
        taxableAmountPaise: Number(row.taxable),
        cgstPaise: Number(row.cgst),
        sgstPaise: Number(row.sgst),
        igstPaise: Number(row.igst),
        totalGstPaise: Number(row.gst),
        totalAmountPaise: Number(row.total),
      };
      const invoice = {
        taxableAmountPaise: Number(row.s_taxable),
        cgstPaise: Number(row.s_cgst),
        sgstPaise: Number(row.s_sgst),
        igstPaise: Number(row.s_igst),
        totalGstPaise: Number(row.s_gst),
        totalAmountPaise: Number(row.s_total),
      };
      const refunded = Number(row.refunded);
      const problems: string[] = [];
      if (credited.totalAmountPaise !== refunded) {
        problems.push('CREDITED_TOTAL_DIFFERS_FROM_REFUNDS');
      }
      for (const key of Object.keys(credited) as Array<keyof typeof credited>) {
        if (credited[key] > invoice[key]) {
          problems.push(`CREDITED_${key}_EXCEEDS_INVOICE`);
        }
      }
      if (
        credited.taxableAmountPaise + credited.totalGstPaise !==
        credited.totalAmountPaise
      ) {
        problems.push('CREDITED_COMPONENTS_DO_NOT_ADD_UP');
      }
      return {
        invoiceId: String(row.invoice_id),
        invoiceNumber: String(row.invoice_number),
        paymentId: String(row.payment_id),
        refunded: { totalAmountPaise: refunded },
        credited,
        invoice,
        problems,
      };
    }),
    fullyCreditedInvoices: fullRows.map(row => ({
      invoiceId: String(row.invoice_id),
      invoiceNumber: String(row.invoice_number),
      paymentId: String(row.payment_id),
      creditNoteCount: Number(row.n),
    })),
    page,
  };
};
