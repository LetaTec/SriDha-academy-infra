import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { inspectApplicationRole } from '../../../db/applicationRole.js';
import { seedCatalogue } from '../../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  type Database,
} from '../../../db/client.js';
import { MIGRATIONS } from '../../../db/migrations.js';
import { openApplicationDatabase } from '../../../db/startup.js';
import {
  insertDocumentFile,
  pdfBytes,
  sha256Hex,
} from '../../../test/documentDb.js';
import {
  insertAllDocumentFixtures,
  type InsertedFixtures,
} from '../../../test/documentFixtures.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import {
  asPostgresAdmin,
  postgresSuite,
  postgresUrl,
} from '../../../test/postgres.js';
import { renderCreditNotePdf } from './creditNotePdf.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { verifyStoredDocument } from './documents.service.js';
import { storeDocument } from './documents.store.js';

// Concurrency, upgrade and privilege behaviour of stored documents on a
// real PostgreSQL server. Needs TEST_DATABASE_URL (creates and drops its
// own databases and roles).

const local = { mode: 'disable' as const, ca: null };
const NOW = () => new Date('2026-11-29T00:00:00.000Z');
const options = { legalConfig: TEST_ONLY_LEGAL_CONFIG, now: NOW };

const countDocuments = async (db: Database, where = 'TRUE') =>
  Number(
    (
      await db.get<{ n: number | string }>(
        `SELECT COUNT(*) AS n FROM document_files WHERE ${where}`,
      )
    )?.n,
  );

describe(
  'Stored documents on real PostgreSQL',
  postgresSuite('documents.postgres'),
  () => {
    const suffix = randomBytes(6).toString('hex');
    const databaseName = `sridha_doc_test_${suffix}`;
    const upgradeName = `sridha_doc_up_${suffix}`;
    let db: Database;
    let fx: InsertedFixtures;

    before(async () => {
      await asPostgresAdmin(`CREATE DATABASE ${databaseName}`);
      db = await openDatabase(postgresUrl(databaseName), 20, local);
      await runMigrations(db);
      await seedCatalogue(db);
      fx = await insertAllDocumentFixtures(db);
    });
    after(async () => {
      await db?.close();
      await asPostgresAdmin(
        `DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`,
      );
      await asPostgresAdmin(
        `DROP DATABASE IF EXISTS ${upgradeName} WITH (FORCE)`,
      );
    });

    it('runs on PostgreSQL 16 with the built-in sha256 the trigger relies on', async () => {
      const row = await db.get<{ v: string; h: string }>(
        `SELECT current_setting('server_version_num') AS v,
                encode(sha256('abc'::bytea), 'hex') AS h`,
      );
      assert.ok(Number(row!.v) >= 160000, `server ${row!.v}`);
      assert.equal(
        row!.h,
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    });

    it('stores exactly one invoice document, with identical bytes for every concurrent caller', async () => {
      const id = fx.invoices.intra.invoiceId;
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          storeDocument(db, 'INVOICE', id, options),
        ),
      );
      assert.equal(results.filter(r => r.created).length, 1);
      assert.equal(new Set(results.map(r => r.document.sha256)).size, 1);
      assert.equal(
        new Set(results.map(r => r.document.content.toString('base64'))).size,
        1,
      );
      assert.equal(await countDocuments(db, `invoice_id = '${id}'`), 1);
      assert.deepEqual(
        await verifyStoredDocument(db, { kind: 'INVOICE', id }),
        { ok: true, problems: [] },
      );
    });

    it('renders once for ten concurrent callers: the others wait for the first and read its stored document', async () => {
      const id = fx.creditNotes['intra-final'].creditNoteId;
      let renders = 0;
      const counting = {
        creditNote: (...args: Parameters<typeof renderCreditNotePdf>) => {
          renders += 1;
          return renderCreditNotePdf(...args);
        },
      };
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          storeDocument(db, 'CREDIT_NOTE', id, {
            ...options,
            renderers: counting,
          }),
        ),
      );
      assert.equal(renders, 1);
      assert.equal(results.filter(r => r.created).length, 1);
      assert.equal(new Set(results.map(r => r.document.sha256)).size, 1);
    });

    it('stores exactly one credit note document under concurrency', async () => {
      const id = fx.creditNotes['inter-partial'].creditNoteId;
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          storeDocument(db, 'CREDIT_NOTE', id, options),
        ),
      );
      assert.equal(results.filter(r => r.created).length, 1);
      assert.equal(new Set(results.map(r => r.document.sha256)).size, 1);
      assert.equal(await countDocuments(db, `credit_note_id = '${id}'`), 1);
    });

    it('concurrent callers that are refused store nothing and all get the same error', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () =>
          storeDocument(db, 'INVOICE', fx.invoices.inter.invoiceId, {
            legalConfig: {
              ...TEST_ONLY_LEGAL_CONFIG,
              supplierCin: { value: null, proposed: null },
            },
            now: NOW,
          }),
        ),
      );
      for (const result of results) {
        assert.equal(result.status, 'rejected');
        assert.ok(
          result.status === 'rejected' &&
            result.reason instanceof DocumentError &&
            result.reason.code === DOCUMENT_ERROR.legalDetailsIncomplete,
        );
      }
      assert.equal(
        await countDocuments(
          db,
          `invoice_id = '${fx.invoices.inter.invoiceId}'`,
        ),
        0,
      );
    });

    it('the database refuses a wrong sha256, a wrong size, non-PDF bytes, both or neither reference, a duplicate, and any change', async () => {
      const free = fx.invoices.odd.invoiceId;
      const bad = (o: Parameters<typeof insertDocumentFile>[1], re: RegExp) =>
        assert.rejects(insertDocumentFile(db, o), re);
      await bad(
        { invoiceId: free, sha256: sha256Hex(Buffer.from('x')) },
        /sha256/,
      );
      await bad({ invoiceId: free, byteSize: 7 }, /byte_size/);
      await bad(
        { invoiceId: free, content: Buffer.from('<html></html>') },
        /PDF/,
      );
      await bad(
        {
          invoiceId: free,
          creditNoteId: fx.creditNotes['intra-final'].creditNoteId,
        },
        /exactly_one_document|check/i,
      );
      await bad({}, /exactly_one_document|check/i);
      await bad(
        { invoiceId: fx.invoices.intra.invoiceId, content: pdfBytes('dup') },
        /duplicate key/,
      );
      await bad({ invoiceId: 'missing' }, /foreign key/);
      await assert.rejects(
        db.query(`UPDATE document_files SET template_version = 'x'`),
        /immutable/,
      );
      await assert.rejects(db.query(`DELETE FROM document_files`), /immutable/);
      await assert.rejects(
        db.query(`TRUNCATE document_files`),
        /cannot be truncated/,
      );
      // a document of its own is accepted
      await insertDocumentFile(db, { id: 'pg-ok', invoiceId: free });
      assert.equal(await countDocuments(db, `invoice_id = '${free}'`), 1);
    });

    it('upgrades a populated 036 database without touching a financial row', async () => {
      await asPostgresAdmin(`CREATE DATABASE ${upgradeName}`);
      const up = await openDatabase(postgresUrl(upgradeName), 5, local);
      try {
        await up.exec(
          'CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL)',
        );
        const position = MIGRATIONS.findIndex(
          m => m.id === '037_document_files',
        );
        assert.ok(position > 0);
        for (const migration of MIGRATIONS.slice(0, position)) {
          await up.transaction(async tx => {
            await tx.exec(migration.sql);
            await tx.query(
              'INSERT INTO schema_migrations (id, applied_at) VALUES ($1, now())',
              [migration.id],
            );
          });
        }
        await seedCatalogue(up);
        const populated = await insertAllDocumentFixtures(up);
        const digest = async () =>
          (
            await up.all<{ t: string; h: string }>(
              `SELECT 'invoices' AS t, md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM invoices x
               UNION ALL SELECT 'payments', md5(string_agg(x::text, '|' ORDER BY x::text)) FROM payments x
               UNION ALL SELECT 'snapshots', md5(string_agg(x::text, '|' ORDER BY x::text)) FROM payment_tax_snapshots x
               UNION ALL SELECT 'credit_notes', md5(string_agg(x::text, '|' ORDER BY x::text)) FROM credit_notes x
               UNION ALL SELECT 'refunds', md5(string_agg(x::text, '|' ORDER BY x::text)) FROM payment_refunds x
               ORDER BY 1`,
            )
          ).map(r => `${r.t}:${r.h}`);
        const before = await digest();
        assert.equal(before.length, 5);

        await runMigrations(up);

        assert.deepEqual(await digest(), before);
        assert.equal(await countDocuments(up), 0);
        const stored = await storeDocument(
          up,
          'INVOICE',
          populated.invoices.intra.invoiceId,
          options,
        );
        assert.equal(stored.created, true);
        assert.deepEqual(
          await digest(),
          before,
          'storing a document changes no financial row',
        );
      } finally {
        await up.close();
      }
    });
  },
);

describe(
  'Stored documents as the restricted application role',
  postgresSuite('documents.postgres.roles'),
  () => {
    const suffix = randomBytes(5).toString('hex');
    const database = `sridha_docrole_${suffix}`;
    const password = randomBytes(18).toString('hex');
    const owner = { name: `sridha_d_own_${suffix}`, password };
    const app = { name: `sridha_d_app_${suffix}`, password };
    let db: Database;
    let ownerDb: Database;
    let fx: InsertedFixtures;

    before(async () => {
      for (const role of [owner, app]) {
        await asPostgresAdmin(
          `CREATE ROLE ${role.name} LOGIN PASSWORD '${role.password}'`,
        );
      }
      await asPostgresAdmin(`CREATE DATABASE ${database} OWNER ${owner.name}`);
      db = await openApplicationDatabase({
        databaseUrl: postgresUrl(database, app),
        migrationDatabaseUrl: postgresUrl(database, owner),
        databaseTls: local,
        pgMaxConnections: 10,
      });
      ownerDb = await openDatabase(postgresUrl(database, owner), 2, local);
      await seedCatalogue(ownerDb);
      fx = await insertAllDocumentFixtures(db);
    });
    after(async () => {
      await db?.close();
      await ownerDb?.close();
      await asPostgresAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      for (const role of [owner, app]) {
        await asPostgresAdmin(`DROP ROLE IF EXISTS ${role.name}`);
      }
    });

    it('is still a correctly restricted role with document_files in place', async () => {
      assert.deepEqual((await inspectApplicationRole(db)).problems, []);
    });

    it('can insert and read a document (including the advisory lock), but not change or remove one', async () => {
      const id = fx.invoices.intra.invoiceId;
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          storeDocument(db, 'INVOICE', id, options),
        ),
      );
      assert.equal(results.filter(r => r.created).length, 1);
      assert.equal(await countDocuments(db), 1);

      await assert.rejects(
        db.query(`UPDATE document_files SET template_version = 'x'`),
        /permission denied/,
      );
      await assert.rejects(
        db.query(`DELETE FROM document_files`),
        /permission denied/,
      );
      await assert.rejects(
        db.query(`TRUNCATE document_files`),
        /permission denied/,
      );
      // and the owner is stopped by the guards themselves
      await assert.rejects(
        ownerDb.query(`DELETE FROM document_files`),
        /immutable/,
      );
      await assert.rejects(
        ownerDb.query(`TRUNCATE document_files`),
        /cannot be truncated/,
      );
    });

    it('a forged row from the application role still has to pass the guards', async () => {
      // The role may INSERT: a forged row still has to pass the guards
      await assert.rejects(
        insertDocumentFile(db, {
          invoiceId: fx.invoices.inter.invoiceId,
          content: Buffer.from('not a pdf'),
        }),
        /PDF/,
      );
    });
  },
);
