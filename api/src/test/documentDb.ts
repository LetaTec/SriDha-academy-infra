import { createHash } from 'node:crypto';

import type { Database } from '../db/client.js';

// Raw document_files access for tests of the database guards

export const pdfBytes = (body = 'sample') =>
  Buffer.from(`%PDF-1.7\n% ${body}\n%%EOF\n`, 'latin1');

export const sha256Hex = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

export type DocumentFileOverrides = Partial<{
  id: string;
  invoiceId: string | null;
  creditNoteId: string | null;
  content: Buffer;
  contentType: string;
  byteSize: number;
  sha256: string;
  templateVersion: string;
}>;

export const insertDocumentFile = (db: Database, o: DocumentFileOverrides) => {
  const content = o.content ?? pdfBytes();
  return db.query(
    `INSERT INTO document_files (id, invoice_id, credit_note_id, content,
       content_type, byte_size, sha256, template_version, rendered_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '2026-11-29T00:00:00Z', '2026-11-29T00:00:00Z')`,
    [
      o.id ?? `doc-${Math.random().toString(36).slice(2)}`,
      o.invoiceId ?? null,
      o.creditNoteId ?? null,
      content,
      o.contentType ?? 'application/pdf',
      o.byteSize ?? content.length,
      o.sha256 ?? sha256Hex(content),
      o.templateVersion ?? 'test-v1',
    ],
  );
};
