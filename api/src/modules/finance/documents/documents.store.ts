import { createHash, randomUUID } from 'node:crypto';

import {
  transaction,
  type Database,
  type DatabaseClient,
} from '../../../db/client.js';
import { logger } from '../../../logging/logger.js';
import { renderCreditNotePdf } from './creditNotePdf.js';
import {
  assertLegalComplete,
  type DocumentKind,
  type LegalConfig,
} from './document.legal.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import {
  buildCreditNoteModel,
  buildInvoiceModel,
  type CreditNoteDocumentModel,
  type InvoiceDocumentModel,
} from './documentModel.js';
import {
  validateCreditNoteModel,
  validateInvoiceModel,
} from './documentValidation.js';
import {
  findStoredDocument,
  insertStoredDocument,
  loadCreditNoteSource,
  loadInvoiceSource,
  lockDocument,
  type DocumentTarget,
  type StoredDocument,
} from './documents.repository.js';
import { renderInvoicePdf } from './invoicePdf.js';
import type { RenderedDocument, RenderOptions } from './renderTypes.js';
import { TEMPLATE_VERSION } from './templateVersion.js';

// The storage pipeline: render a document in ISSUE mode and store it once.
//
// A stored document is the document: storeDocument returns the stored bytes
// unchanged whenever a row exists and never renders again, so a later
// template, wording or font change cannot alter what a customer was given.
// Only ISSUE mode output is ever stored: the legal gate (document.legal.ts)
// runs on every call, and the rendered output is checked to be ISSUE output
// with no specimen banner or pending marker. Rendering is read-only on every
// financial record.
//
// This module accepts a configuration and a renderer so that tests can drive
// it. Production code must not import it: documents.service.ts is the only
// production importer (documents.gate.test.ts enforces this), and it passes
// the frozen production configuration and the real renderers.

export type InvoiceRenderer = (
  model: InvoiceDocumentModel,
  options: RenderOptions,
) => Promise<RenderedDocument>;
export type CreditNoteRenderer = (
  model: CreditNoteDocumentModel,
  options: RenderOptions,
) => Promise<RenderedDocument>;

// Seam for tests (count renders, change the output); never exposed by the
// production entry point
export type Renderers = Partial<{
  invoice: InvoiceRenderer;
  creditNote: CreditNoteRenderer;
}>;

export type StoreOptions = {
  legalConfig: LegalConfig;
  now: () => Date;
  // Recorded with a newly stored document
  templateVersion?: string;
  renderers?: Renderers;
};

export type StoreResult = {
  document: StoredDocument;
  // False when the document was already stored (nothing was rendered)
  created: boolean;
};

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

// Reads the stored rows, validates them and draws the document
// Defence in depth behind the legal gate: whatever a renderer returned must
// be ISSUE output. (Markers are not searched for in the drawn strings: those
// include customer text, which must never be able to block its own invoice.
// An ISSUE render prints only gate-checked legal text, never a marker.)
const assertIssueOutput = (
  rendered: RenderedDocument,
  kind: DocumentKind,
): void => {
  if (rendered.mode !== 'ISSUE') {
    throw new DocumentError(
      DOCUMENT_ERROR.notIssueOutput,
      'Only ISSUE-mode output is stored; this output is a specimen',
      { kind, mode: rendered.mode },
    );
  }
};

// Reads the stored rows, validates them and draws the document
export const buildAndRender = async (
  db: DatabaseClient,
  target: DocumentTarget,
  render: RenderOptions,
  renderers: Renderers,
): Promise<RenderedDocument> => {
  if (target.kind === 'INVOICE') {
    const source = await loadInvoiceSource(db, target.id);
    if (!source) {
      throw new DocumentError(
        DOCUMENT_ERROR.invoiceNotFound,
        'No such invoice',
        { invoiceId: target.id },
      );
    }
    const model = buildInvoiceModel(source);
    validateInvoiceModel(model);
    return (renderers.invoice ?? renderInvoicePdf)(model, render);
  }
  const source = await loadCreditNoteSource(db, target.id);
  if (!source) {
    throw new DocumentError(
      DOCUMENT_ERROR.creditNoteNotFound,
      'No such credit note',
      { creditNoteId: target.id },
    );
  }
  const model = buildCreditNoteModel(source);
  validateCreditNoteModel(model);
  return (renderers.creditNote ?? renderCreditNotePdf)(model, render);
};

export const target = (kind: DocumentKind, id: string): DocumentTarget =>
  ({ kind, id }) as DocumentTarget;

export const storeDocument = async (
  db: Database,
  kind: DocumentKind,
  id: string,
  options: StoreOptions,
): Promise<StoreResult> => {
  const subject = target(kind, id);
  try {
    return await transaction(db, async tx => {
      // One caller at a time per document; the others then find its result
      await lockDocument(tx, subject);
      const existing = await findStoredDocument(tx, subject);
      if (existing) {
        return { document: existing, created: false };
      }

      assertLegalComplete(kind, options.legalConfig);
      const rendered = await buildAndRender(
        tx,
        subject,
        { mode: 'ISSUE', legal: options.legalConfig },
        options.renderers ?? {},
      );
      assertIssueOutput(rendered, kind);

      const bytes = rendered.bytes;
      const now = options.now().toISOString();
      const record = {
        id: randomUUID(),
        invoiceId: kind === 'INVOICE' ? id : null,
        creditNoteId: kind === 'CREDIT_NOTE' ? id : null,
        content: bytes,
        byteSize: bytes.length,
        // Computed here; the database trigger computes it again
        sha256: sha256Hex(bytes),
        templateVersion: options.templateVersion ?? TEMPLATE_VERSION,
        renderedAt: now,
        createdAt: now,
      };
      await insertStoredDocument(tx, record);
      const stored = await findStoredDocument(tx, subject);
      if (!stored) {
        throw new DocumentError(
          DOCUMENT_ERROR.storageFailed,
          'The document was not stored',
          { kind, id },
        );
      }
      logger.info('documents.stored', {
        kind,
        documentId: stored.id,
        sourceId: id,
        sha256: stored.sha256,
        bytes: stored.byteSize,
        pages: rendered.pageCount,
        templateVersion: stored.templateVersion,
      });
      return { document: stored, created: stored.id === record.id };
    });
  } catch (error) {
    if (error instanceof DocumentError) {
      logger.warn('documents.refused', {
        kind,
        sourceId: id,
        code: error.code,
      });
    }
    throw error;
  }
};
