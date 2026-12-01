import type { Database, DatabaseClient } from '../../../db/client.js';
import {
  assertLegalComplete,
  PRODUCTION_LEGAL_CONFIG,
  type DocumentKind,
  type LegalConfig,
  type RenderMode,
} from './document.legal.js';
import {
  findStoredDocument,
  type DocumentTarget,
} from './documents.repository.js';
import {
  buildAndRender,
  sha256Hex,
  storeDocument,
  target,
  type StoreResult,
} from './documents.store.js';
import type { RenderedDocument } from './renderTypes.js';

// The entry points production code uses for invoice and credit-note PDFs.
//
// Storing takes NO configuration: it always uses the frozen production legal
// configuration (document.legal.ts), in which every field the owner and the
// chartered accountant have not approved is unresolved. Until they are all
// resolved, getOrRenderDocument refuses with DOCUMENT_LEGAL_DETAILS_INCOMPLETE
// and stores nothing. Specimen output exists only through renderDocument and
// is never stored.

export type GetOrRenderOptions = { now: () => Date };
export type GetOrRenderResult = StoreResult;

export const getOrRenderDocument = (
  db: Database,
  kind: DocumentKind,
  id: string,
  options: GetOrRenderOptions,
): Promise<GetOrRenderResult> =>
  storeDocument(db, kind, id, {
    legalConfig: PRODUCTION_LEGAL_CONFIG,
    now: options.now,
  });

// Renders without storing. SPECIMEN output carries a banner on every page
// and a marker for each unresolved legal field; ISSUE output is what would
// be stored (and refuses while required legal details are unresolved).
export const renderDocument = async (
  db: DatabaseClient,
  kind: DocumentKind,
  id: string,
  options: {
    mode: RenderMode;
    legalConfig: LegalConfig;
  },
): Promise<RenderedDocument> => {
  if (options.mode === 'ISSUE') assertLegalComplete(kind, options.legalConfig);
  return buildAndRender(
    db,
    target(kind, id),
    { mode: options.mode, legal: options.legalConfig },
    {},
  );
};

export type VerifyResult = { ok: boolean; problems: string[] };

// What production can check about a stored document without a PDF reader:
// the bytes still hash to the recorded sha256, are as long as recorded, and
// begin with the PDF signature. (Tests additionally compare the text with
// the records, using a test-only extractor.)
export const verifyStoredDocument = async (
  db: DatabaseClient,
  subject: DocumentTarget,
): Promise<VerifyResult> => {
  const stored = await findStoredDocument(db, subject);
  if (!stored) return { ok: false, problems: ['no stored document'] };
  const problems: string[] = [];
  if (sha256Hex(stored.content) !== stored.sha256) {
    problems.push('sha256 does not match the stored bytes');
  }
  if (stored.content.length !== stored.byteSize) {
    problems.push('byte size does not match the stored bytes');
  }
  if (stored.content.subarray(0, 5).toString('latin1') !== '%PDF-') {
    problems.push('content does not start with %PDF-');
  }
  return { ok: problems.length === 0, problems };
};
