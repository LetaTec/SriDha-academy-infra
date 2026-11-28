import type { CreditNote } from '../../../contracts/finance.js';
import type { DatabaseClient, Row } from '../../../db/client.js';
import { deriveIndianFiscalYear } from './invoices.repository.js';

export type NewCreditNote = Omit<CreditNote, 'createdAt' | 'status'> & {
  timestamp: string;
};

const num = (value: unknown) => Number(value ?? 0);

export const toCreditNote = (row: Row): CreditNote => ({
  id: String(row.id),
  creditNoteNumber: String(row.credit_note_number),
  invoiceId: String(row.invoice_id),
  paymentId: String(row.payment_id),
  refundId: String(row.refund_id),
  fiscalYear: String(row.fiscal_year),
  sequenceNumber: num(row.sequence_number),
  issuedAt: new Date(String(row.issued_at)).toISOString(),
  status: 'ISSUED',
  taxableAmountPaise: num(row.taxable_amount_paise),
  cgstPaise: num(row.cgst_paise),
  sgstPaise: num(row.sgst_paise),
  igstPaise: num(row.igst_paise),
  totalGstPaise: num(row.total_gst_paise),
  totalAmountPaise: num(row.total_amount_paise),
  cgstRateBasisPoints: num(row.cgst_rate_basis_points),
  sgstRateBasisPoints: num(row.sgst_rate_basis_points),
  igstRateBasisPoints: num(row.igst_rate_basis_points),
  calculationVersion: String(row.calculation_version),
  roundingPolicy: String(row.rounding_policy),
  reason: String(row.reason),
  createdAt: new Date(String(row.created_at)).toISOString(),
});

/**
 * Allocates the next credit note number for the financial year of `date`,
 * atomically, from the credit note sequence (separate from invoices).
 * Format: `CN/26-27/000001` (15 characters, within CGST Rule 46(b)'s 16).
 * The database refuses a credit note that does not take the number just
 * allocated, and a rolled-back transaction gives the number back.
 */
export const allocateCreditNoteNumber = async (
  db: DatabaseClient,
  date: Date,
): Promise<{
  creditNoteNumber: string;
  fiscalYear: string;
  sequenceNumber: number;
}> => {
  const fiscalYear = deriveIndianFiscalYear(date);
  const row = await db.get<{ current_sequence: string | number | bigint }>(
    `INSERT INTO credit_note_sequences (fiscal_year, current_sequence)
     VALUES ($1, 1)
     ON CONFLICT (fiscal_year)
     DO UPDATE SET current_sequence = credit_note_sequences.current_sequence + 1
     RETURNING current_sequence`,
    [fiscalYear],
  );
  if (!row) {
    throw new Error(
      `Failed to allocate credit note sequence for FY ${fiscalYear}`,
    );
  }
  const sequenceNumber = Number(row.current_sequence);
  const creditNoteNumber = `CN/${fiscalYear}/${String(sequenceNumber).padStart(6, '0')}`;
  if (creditNoteNumber.length > 16) {
    throw new RangeError(
      `Allocated credit note number '${creditNoteNumber}' exceeds the statutory 16-character limit of CGST Rule 46(b)`,
    );
  }
  return { creditNoteNumber, fiscalYear, sequenceNumber };
};

export const insertCreditNote = (db: DatabaseClient, note: NewCreditNote) =>
  db.query(
    `INSERT INTO credit_notes (
       id, credit_note_number, invoice_id, payment_id, refund_id, fiscal_year,
       sequence_number, issued_at, status, taxable_amount_paise, cgst_paise,
       sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
       cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
       calculation_version, rounding_policy, reason, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ISSUED', $9, $10, $11, $12, $13,
       $14, $15, $16, $17, $18, $19, $20, $21)`,
    [
      note.id,
      note.creditNoteNumber,
      note.invoiceId,
      note.paymentId,
      note.refundId,
      note.fiscalYear,
      note.sequenceNumber,
      note.issuedAt,
      note.taxableAmountPaise,
      note.cgstPaise,
      note.sgstPaise,
      note.igstPaise,
      note.totalGstPaise,
      note.totalAmountPaise,
      note.cgstRateBasisPoints,
      note.sgstRateBasisPoints,
      note.igstRateBasisPoints,
      note.calculationVersion,
      note.roundingPolicy,
      note.reason,
      note.timestamp,
    ],
  );

export const findCreditNoteByRefundId = async (
  db: DatabaseClient,
  refundId: string,
): Promise<CreditNote | null> => {
  const row = await db.get('SELECT * FROM credit_notes WHERE refund_id = $1', [
    refundId,
  ]);
  return row ? toCreditNote(row) : null;
};

export const listCreditNotesForInvoice = async (
  db: DatabaseClient,
  invoiceId: string,
): Promise<CreditNote[]> =>
  (
    await db.all(
      `SELECT * FROM credit_notes WHERE invoice_id = $1
       ORDER BY fiscal_year, sequence_number`,
      [invoiceId],
    )
  ).map(toCreditNote);

// What the invoice's credit notes have credited so far, by component
export const sumCreditNotesForInvoice = async (
  db: DatabaseClient,
  invoiceId: string,
) => {
  const row = await db.get<Row>(
    `SELECT COALESCE(SUM(taxable_amount_paise), 0) AS taxable,
            COALESCE(SUM(cgst_paise), 0) AS cgst,
            COALESCE(SUM(sgst_paise), 0) AS sgst,
            COALESCE(SUM(igst_paise), 0) AS igst,
            COALESCE(SUM(total_gst_paise), 0) AS gst,
            COALESCE(SUM(total_amount_paise), 0) AS total
     FROM credit_notes WHERE invoice_id = $1`,
    [invoiceId],
  );
  return {
    taxableAmountPaise: num(row?.taxable),
    cgstPaise: num(row?.cgst),
    sgstPaise: num(row?.sgst),
    igstPaise: num(row?.igst),
    totalGstPaise: num(row?.gst),
    totalAmountPaise: num(row?.total),
  };
};

// PROCESSED refunds of payments that have an invoice and its tax snapshot,
// and no credit note yet. A refund whose last attempt failed waits for its
// retry time and never-tried refunds come first, so failures cannot crowd
// out the queue. Test payments are never invoiced and never listed.
export const listRefundIdsAwaitingCreditNote = async (
  db: DatabaseClient,
  params: { now: string; limit: number },
): Promise<string[]> => {
  const rows = await db.all<{ id: string }>(
    `SELECT r.id FROM payment_refunds r
     JOIN payments p ON p.id = r.payment_id
     JOIN invoices i ON i.payment_id = r.payment_id
     JOIN payment_tax_snapshots s ON s.invoice_id = i.id
     LEFT JOIN credit_notes c ON c.refund_id = r.id
     LEFT JOIN credit_note_issuance_attempts a ON a.refund_id = r.id
     WHERE r.status = 'PROCESSED'
       AND p.provider <> 'TEST'
       AND c.id IS NULL
       AND (a.refund_id IS NULL OR a.next_attempt_at <= $1)
     ORDER BY COALESCE(a.attempts, 0) ASC, r.processed_at ASC, r.id ASC
     LIMIT $2`,
    [params.now, params.limit],
  );
  return rows.map(row => String(row.id));
};

// Same atomic count-and-delay statement as invoice issuance failures
export const recordCreditNoteFailure = (
  db: DatabaseClient,
  failure: {
    refundId: string;
    reason: string | null;
    error: string;
    at: string;
    baseDelayHours: number;
    maxDelayHours: number;
  },
) =>
  db.get<{ attempts: number; next_attempt_at: string }>(
    `INSERT INTO credit_note_issuance_attempts AS a (
       refund_id, attempts, last_reason, last_error, last_attempt_at, next_attempt_at
     )
     VALUES ($1, 1, $2, $3, $4,
       $4::timestamptz + make_interval(hours => LEAST($5::int, $6::int)))
     ON CONFLICT (refund_id) DO UPDATE SET
       attempts = a.attempts + 1,
       last_reason = EXCLUDED.last_reason,
       last_error = EXCLUDED.last_error,
       last_attempt_at = EXCLUDED.last_attempt_at,
       next_attempt_at = EXCLUDED.last_attempt_at + make_interval(hours => LEAST(
         $5::int * (2 ^ LEAST(a.attempts, 20))::int,
         $6::int))
     RETURNING attempts, next_attempt_at`,
    [
      failure.refundId,
      failure.reason,
      failure.error,
      failure.at,
      failure.baseDelayHours,
      failure.maxDelayHours,
    ],
  );

export const clearCreditNoteFailure = (db: DatabaseClient, refundId: string) =>
  db.query('DELETE FROM credit_note_issuance_attempts WHERE refund_id = $1', [
    refundId,
  ]);

export const countDeferredCreditNotes = async (
  db: DatabaseClient,
  now: string,
) =>
  num(
    (
      await db.get<{ n: string | number }>(
        'SELECT COUNT(*) AS n FROM credit_note_issuance_attempts WHERE next_attempt_at > $1',
        [now],
      )
    )?.n,
  );

// Read-only reconciliation: processed refunds of invoiced payments with no
// credit note, oldest first
export const listMissingCreditNotes = async (
  db: DatabaseClient,
  page: { limit: number; offset: number },
) =>
  db.all<Row>(
    `SELECT r.id AS refund_id, r.payment_id, i.invoice_number, r.amount_paise,
            r.processed_at, a.attempts, a.last_error
     FROM payment_refunds r
     JOIN invoices i ON i.payment_id = r.payment_id
     JOIN payment_tax_snapshots s ON s.invoice_id = i.id
     JOIN payments p ON p.id = r.payment_id
     LEFT JOIN credit_notes c ON c.refund_id = r.id
     LEFT JOIN credit_note_issuance_attempts a ON a.refund_id = r.id
     WHERE r.status = 'PROCESSED' AND p.provider <> 'TEST' AND c.id IS NULL
     ORDER BY r.processed_at ASC, r.id ASC
     LIMIT $1 OFFSET $2`,
    [page.limit, page.offset],
  );

export const countMissingCreditNotes = async (db: DatabaseClient) =>
  num(
    (
      await db.get<{ n: string | number }>(
        `SELECT COUNT(*) AS n
         FROM payment_refunds r
         JOIN invoices i ON i.payment_id = r.payment_id
         JOIN payment_tax_snapshots s ON s.invoice_id = i.id
         JOIN payments p ON p.id = r.payment_id
         LEFT JOIN credit_notes c ON c.refund_id = r.id
         WHERE r.status = 'PROCESSED' AND p.provider <> 'TEST' AND c.id IS NULL`,
      )
    )?.n,
  );

// Invoices with at least one credit note whose credited amounts disagree
// with the refunds processed for the payment, or exceed the invoice
const MISMATCH_FROM = `
  FROM invoices i
  JOIN payment_tax_snapshots s ON s.invoice_id = i.id
  JOIN (
    SELECT invoice_id,
           SUM(taxable_amount_paise) AS taxable, SUM(cgst_paise) AS cgst,
           SUM(sgst_paise) AS sgst, SUM(igst_paise) AS igst,
           SUM(total_gst_paise) AS gst, SUM(total_amount_paise) AS total
    FROM credit_notes GROUP BY invoice_id
  ) c ON c.invoice_id = i.id
  LEFT JOIN (
    SELECT r.payment_id, SUM(r.amount_paise) AS processed
    FROM payment_refunds r
    JOIN credit_notes n ON n.refund_id = r.id
    WHERE r.status = 'PROCESSED' GROUP BY r.payment_id
  ) r ON r.payment_id = i.payment_id
  WHERE c.total IS DISTINCT FROM COALESCE(r.processed, 0)
     OR c.taxable > s.taxable_amount_paise
     OR c.cgst > s.cgst_paise OR c.sgst > s.sgst_paise OR c.igst > s.igst_paise
     OR c.total > s.total_amount_paise
     OR c.taxable + c.gst <> c.total`;

export const listCreditNoteMismatches = (
  db: DatabaseClient,
  page: { limit: number; offset: number },
) =>
  db.all<Row>(
    `SELECT i.id AS invoice_id, i.invoice_number, i.payment_id,
            s.taxable_amount_paise AS s_taxable, s.cgst_paise AS s_cgst,
            s.sgst_paise AS s_sgst, s.igst_paise AS s_igst,
            s.total_gst_paise AS s_gst, s.total_amount_paise AS s_total,
            c.taxable, c.cgst, c.sgst, c.igst, c.gst, c.total,
            COALESCE(r.processed, 0) AS refunded
     ${MISMATCH_FROM}
     ORDER BY i.fiscal_year, i.sequence_number
     LIMIT $1 OFFSET $2`,
    [page.limit, page.offset],
  );

export const countCreditNoteMismatches = async (db: DatabaseClient) =>
  num(
    (
      await db.get<{ n: string | number }>(
        `SELECT COUNT(*) AS n ${MISMATCH_FROM}`,
      )
    )?.n,
  );

export const listFullyCreditedInvoices = (
  db: DatabaseClient,
  page: { limit: number; offset: number },
) =>
  db.all<Row>(
    `SELECT i.id AS invoice_id, i.invoice_number, i.payment_id, c.n
     FROM invoices i
     JOIN payment_tax_snapshots s ON s.invoice_id = i.id
     JOIN (
       SELECT invoice_id, SUM(total_amount_paise) AS total, COUNT(*) AS n
       FROM credit_notes GROUP BY invoice_id
     ) c ON c.invoice_id = i.id
     WHERE c.total = s.total_amount_paise
     ORDER BY i.fiscal_year, i.sequence_number
     LIMIT $1 OFFSET $2`,
    [page.limit, page.offset],
  );
