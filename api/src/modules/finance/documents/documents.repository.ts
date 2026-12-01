import type { DatabaseClient, Row } from '../../../db/client.js';
import type { CreditNoteSource, InvoiceSource } from './documentModel.js';

// Reads the stored records a document is assembled from (read-only: nothing
// here writes to invoices, credit notes, payments, refunds or snapshots),
// and reads and writes document_files.

export type DocumentTarget =
  { kind: 'INVOICE'; id: string } | { kind: 'CREDIT_NOTE'; id: string };

export type StoredDocument = {
  id: string;
  invoiceId: string | null;
  creditNoteId: string | null;
  content: Buffer;
  contentType: string;
  byteSize: number;
  sha256: string;
  templateVersion: string;
  renderedAt: string;
  createdAt: string;
};

export const loadInvoiceSource = async (
  db: DatabaseClient,
  invoiceId: string,
): Promise<InvoiceSource | null> => {
  const invoice = await db.get<Row>('SELECT * FROM invoices WHERE id = $1', [
    invoiceId,
  ]);
  if (!invoice) return null;
  const payment = await db.get<Row>('SELECT * FROM payments WHERE id = $1', [
    invoice.payment_id,
  ]);
  if (!payment) return null;
  const snapshot = await db.get<Row>(
    'SELECT * FROM payment_tax_snapshots WHERE payment_id = $1',
    [invoice.payment_id],
  );
  return { invoice, payment, snapshot };
};

export const loadCreditNoteSource = async (
  db: DatabaseClient,
  creditNoteId: string,
): Promise<CreditNoteSource | null> => {
  const creditNote = await db.get<Row>(
    'SELECT * FROM credit_notes WHERE id = $1',
    [creditNoteId],
  );
  if (!creditNote) return null;
  const invoice = await db.get<Row>('SELECT * FROM invoices WHERE id = $1', [
    creditNote.invoice_id,
  ]);
  const payment = await db.get<Row>('SELECT * FROM payments WHERE id = $1', [
    creditNote.payment_id,
  ]);
  const snapshot = invoice
    ? await db.get<Row>(
        'SELECT * FROM payment_tax_snapshots WHERE payment_id = $1',
        [invoice.payment_id],
      )
    : null;
  const refund = await db.get<Row>(
    'SELECT * FROM payment_refunds WHERE id = $1',
    [creditNote.refund_id],
  );
  // The invoice's credit notes up to and including this one, so a document
  // never shows credits issued after it
  const credits = await db.all<Row>(
    `SELECT c.* FROM credit_notes c
       JOIN credit_notes me ON me.id = $1 AND c.invoice_id = me.invoice_id
      WHERE (c.issued_at, c.fiscal_year, c.sequence_number)
            <= (me.issued_at, me.fiscal_year, me.sequence_number)
      ORDER BY c.issued_at, c.fiscal_year, c.sequence_number`,
    [creditNoteId],
  );
  return { creditNote, invoice, payment, snapshot, refund, credits };
};

const toStored = (row: Row): StoredDocument => ({
  id: String(row.id),
  invoiceId: row.invoice_id ? String(row.invoice_id) : null,
  creditNoteId: row.credit_note_id ? String(row.credit_note_id) : null,
  content: Buffer.from(row.content as Uint8Array),
  contentType: String(row.content_type),
  byteSize: Number(row.byte_size),
  sha256: String(row.sha256),
  templateVersion: String(row.template_version),
  renderedAt: new Date(String(row.rendered_at)).toISOString(),
  createdAt: new Date(String(row.created_at)).toISOString(),
});

export const findStoredDocument = async (
  db: DatabaseClient,
  target: DocumentTarget,
): Promise<StoredDocument | null> => {
  const column = target.kind === 'INVOICE' ? 'invoice_id' : 'credit_note_id';
  const row = await db.get<Row>(
    `SELECT * FROM document_files WHERE ${column} = $1`,
    [target.id],
  );
  return row ? toStored(row) : null;
};

// Serialises everything that renders or stores one document: a second
// caller waits here, then finds the first caller's stored document. Held
// until the transaction ends. (A row lock on the invoice would need the
// UPDATE privilege the application role does not have on invoices.)
export const lockDocument = async (
  db: DatabaseClient,
  target: DocumentTarget,
): Promise<void> => {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `document_files:${target.kind}:${target.id}`,
  ]);
};

export const insertStoredDocument = async (
  db: DatabaseClient,
  record: Omit<StoredDocument, 'contentType'>,
): Promise<boolean> => {
  const result = await db.query(
    `INSERT INTO document_files (id, invoice_id, credit_note_id, content,
       content_type, byte_size, sha256, template_version, rendered_at, created_at)
     VALUES ($1, $2, $3, $4, 'application/pdf', $5, $6, $7, $8, $9)
     ON CONFLICT DO NOTHING`,
    [
      record.id,
      record.invoiceId,
      record.creditNoteId,
      record.content,
      record.byteSize,
      record.sha256,
      record.templateVersion,
      record.renderedAt,
      record.createdAt,
    ],
  );
  return result.rowCount === 1;
};
