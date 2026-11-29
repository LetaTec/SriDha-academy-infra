import { seedCatalogue } from '../db/catalogueSeed.js';
import { openDatabase, runMigrations, type Database } from '../db/client.js';
import type {
  LegalConfig,
  RenderMode,
} from '../modules/finance/documents/document.legal.js';
import { renderDocument } from '../modules/finance/documents/documents.service.js';
import type { RenderedDocument } from '../modules/finance/documents/renderTypes.js';
import {
  insertAllDocumentFixtures,
  type InsertedFixtures,
} from './documentFixtures.js';

// A migrated database holding the fixed document fixtures, and a way to
// render every one of them

export const openFixtureDatabase = async (): Promise<{
  db: Database;
  fx: InsertedFixtures;
}> => {
  const db = await openDatabase(':memory:');
  await runMigrations(db);
  await seedCatalogue(db);
  return { db, fx: await insertAllDocumentFixtures(db) };
};

export type FixtureDocumentKey = {
  key: string;
  kind: 'INVOICE' | 'CREDIT_NOTE';
  id: string;
};

export const fixtureDocuments = (
  fx: InsertedFixtures,
): FixtureDocumentKey[] => [
  ...Object.entries(fx.invoices).map(([key, v]) => ({
    key: `invoice:${key}`,
    kind: 'INVOICE' as const,
    id: v.invoiceId,
  })),
  ...Object.entries(fx.creditNotes).map(([key, v]) => ({
    key: `creditnote:${key}`,
    kind: 'CREDIT_NOTE' as const,
    id: v.creditNoteId,
  })),
];

export const renderFixtures = async (
  db: Database,
  fx: InsertedFixtures,
  mode: RenderMode,
  legalConfig: LegalConfig,
): Promise<Record<string, RenderedDocument>> => {
  const out: Record<string, RenderedDocument> = {};
  for (const doc of fixtureDocuments(fx)) {
    out[doc.key] = await renderDocument(db, doc.kind, doc.id, {
      mode,
      legalConfig,
    });
  }
  return out;
};
