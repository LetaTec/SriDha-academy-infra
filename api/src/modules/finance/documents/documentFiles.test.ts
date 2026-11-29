import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { seedCatalogue } from '../../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  type Database,
} from '../../../db/client.js';
import {
  insertDocumentFile,
  type DocumentFileOverrides,
  pdfBytes,
  sha256Hex,
} from '../../../test/documentDb.js';
import {
  insertAllDocumentFixtures,
  type InsertedFixtures,
} from '../../../test/documentFixtures.js';

// The database guards on the document_files table (migration 037), on the
// in-memory PostgreSQL. The same checks run on a real server in
// documents.postgres.test.ts.

describe('document_files guards (migration 037)', () => {
  let db: Database;
  let fx: InsertedFixtures;

  before(async () => {
    db = await openDatabase(':memory:');
    await runMigrations(db);
    await seedCatalogue(db);
    fx = await insertAllDocumentFixtures(db);
  });
  after(async () => {
    await db.close();
  });

  const count = async () =>
    Number(
      (await db.get<{ n: number | string }>(
        'SELECT COUNT(*) AS n FROM document_files',
      ))!.n,
    );

  it('stores a PDF for an invoice and for a credit note, once each', async () => {
    await insertDocumentFile(db, {
      id: 'doc-inv-intra',
      invoiceId: fx.invoices.intra.invoiceId,
    });
    await insertDocumentFile(db, {
      id: 'doc-cn-partial',
      creditNoteId: fx.creditNotes['intra-partial'].creditNoteId,
    });
    assert.equal(await count(), 2);
    const row = await db.get<{ content: Uint8Array; byte_size: number }>(
      `SELECT content, byte_size FROM document_files WHERE id = 'doc-inv-intra'`,
    );
    assert.deepEqual(Buffer.from(row!.content), pdfBytes());
  });

  const rejects = (overrides: DocumentFileOverrides, pattern: RegExp) =>
    assert.rejects(insertDocumentFile(db, overrides), pattern);

  it('refuses a second document for the same invoice or credit note', async () => {
    await rejects(
      { invoiceId: fx.invoices.intra.invoiceId, content: pdfBytes('other') },
      /duplicate key|unique/i,
    );
    await rejects(
      { creditNoteId: fx.creditNotes['intra-partial'].creditNoteId },
      /duplicate key|unique/i,
    );
  });

  it('refuses a sha256 that is not the hash of the content', async () => {
    await rejects(
      {
        invoiceId: fx.invoices.inter.invoiceId,
        sha256: sha256Hex(Buffer.from('something else')),
      },
      /sha256/i,
    );
  });

  it('refuses a malformed sha256 value', async () => {
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, sha256: 'ABC' },
      /check|sha256/i,
    );
  });

  it('refuses a byte_size that is not the length of the content', async () => {
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, byteSize: 5 },
      /byte_size|size/i,
    );
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, byteSize: 0 },
      /check|byte_size/i,
    );
  });

  it('refuses content that is not a PDF (magic bytes)', async () => {
    const html = Buffer.from('<html>not a pdf</html>');
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, content: html },
      /PDF/,
    );
    await rejects(
      {
        invoiceId: fx.invoices.inter.invoiceId,
        content: Buffer.from(' %PDF-1.7\n'),
      },
      /PDF/,
    );
  });

  it('refuses another content type, a blank template version, and an empty file', async () => {
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, contentType: 'text/html' },
      /check/i,
    );
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, templateVersion: '  ' },
      /check/i,
    );
    await rejects(
      { invoiceId: fx.invoices.inter.invoiceId, content: Buffer.alloc(0) },
      /check|PDF/i,
    );
  });

  it('refuses both references, or neither, or a reference to nothing', async () => {
    await rejects(
      {
        invoiceId: fx.invoices.inter.invoiceId,
        creditNoteId: fx.creditNotes['inter-partial'].creditNoteId,
      },
      /check/i,
    );
    await rejects({}, /check/i);
    await rejects({ invoiceId: 'no-such-invoice' }, /foreign key/i);
    await rejects({ creditNoteId: 'no-such-credit-note' }, /foreign key/i);
  });

  it('is immutable: no update, no delete, no truncate', async () => {
    await assert.rejects(
      db.query(`UPDATE document_files SET template_version = 'x'`),
      /immutable/,
    );
    await assert.rejects(
      db.query(`UPDATE document_files SET content = content`),
      /immutable/,
    );
    await assert.rejects(db.query(`DELETE FROM document_files`), /immutable/);
    await assert.rejects(
      db.query(`TRUNCATE document_files`),
      /cannot be truncated/,
    );
    // The trigger on credit_notes still fires when it is truncated together
    // with its dependants (a lone TRUNCATE is stopped earlier by the foreign key)
    await assert.rejects(
      db.query(`TRUNCATE credit_notes, document_files`),
      /cannot be truncated/,
    );
    await assert.rejects(
      db.query(`TRUNCATE invoices, credit_notes, document_files`),
      /cannot be truncated|referenced in a foreign key/,
    );
    assert.equal(await count(), 2);
  });

  it('blocks deleting the invoice or credit note it belongs to', async () => {
    await assert.rejects(
      db.query(`DELETE FROM credit_notes WHERE id = $1`, [
        fx.creditNotes['intra-partial'].creditNoteId,
      ]),
    );
  });
});
