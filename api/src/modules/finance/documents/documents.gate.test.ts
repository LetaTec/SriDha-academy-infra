import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';

import { seedCatalogue } from '../../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  type Database,
} from '../../../db/client.js';
import {
  insertInvoiceFixture,
  INVOICE_FIXTURES,
} from '../../../test/documentFixtures.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import { PRODUCTION_LEGAL_CONFIG, type LegalConfig } from './document.legal.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { renderInvoicePdf } from './invoicePdf.js';
import { getOrRenderDocument } from './documents.service.js';
import { storeDocument } from './documents.store.js';

const NOW = () => new Date('2026-11-29T00:00:00.000Z');

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.resolve(here, '../../..');

const documentCount = async (db: Database) =>
  Number(
    (await db.get<{ n: number | string }>(
      'SELECT COUNT(*) AS n FROM document_files',
    ))!.n,
  );

const refusesWith = (code: string) => (error: unknown) => {
  assert.ok(error instanceof DocumentError, String(error));
  assert.equal(error.code, code, error.message);
  return true;
};

describe('production document storage cannot be reached with specimen or test-only configuration', () => {
  let db: Database;
  let invoiceId: string;

  before(async () => {
    db = await openDatabase(':memory:');
    await runMigrations(db);
    await seedCatalogue(db);
    invoiceId = (
      await insertInvoiceFixture(
        db,
        INVOICE_FIXTURES.find(fixture => fixture.key === 'intra')!,
      )
    ).invoiceId;
  });
  after(async () => db.close());

  it('getOrRenderDocument takes no configuration: it always uses the production one, which refuses while anything is unresolved', async () => {
    await assert.rejects(
      getOrRenderDocument(db, 'INVOICE', invoiceId, { now: NOW }),
      refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete),
    );
    assert.equal(await documentCount(db), 0);
    // A caller that tries to smuggle a configuration in gains nothing
    await assert.rejects(
      getOrRenderDocument(db, 'INVOICE', invoiceId, {
        now: NOW,
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
      } as never),
      refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete),
    );
    assert.equal(await documentCount(db), 0);
  });

  it('the storage pipeline still applies the gate to whatever configuration it is given', async () => {
    const withPlaceholder: LegalConfig = {
      ...TEST_ONLY_LEGAL_CONFIG,
      supplierCin: { value: 'TBD', proposed: null },
    };
    for (const config of [PRODUCTION_LEGAL_CONFIG, withPlaceholder]) {
      await assert.rejects(
        storeDocument(db, 'INVOICE', invoiceId, {
          legalConfig: config,
          now: NOW,
        }),
        refusesWith(DOCUMENT_ERROR.legalDetailsIncomplete),
      );
    }
    assert.equal(await documentCount(db), 0);
  });

  it('refuses to store output that is not ISSUE-mode output, whatever the renderer returned', async () => {
    await assert.rejects(
      storeDocument(db, 'INVOICE', invoiceId, {
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
        now: NOW,
        renderers: {
          // A renderer that ignores the requested mode and draws a specimen
          invoice: (model, options) =>
            renderInvoicePdf(model, {
              ...options,
              mode: 'SPECIMEN',
              legal: PRODUCTION_LEGAL_CONFIG,
            }),
        },
      }),
      refusesWith(DOCUMENT_ERROR.notIssueOutput),
    );
    assert.equal(await documentCount(db), 0);
  });

  it('a customer whose name looks like a marker is stored like anyone else', async () => {
    const { invoiceId: other } = await insertInvoiceFixture(db, {
      ...INVOICE_FIXTURES.find(fixture => fixture.key === 'intra')!,
      key: 'marker-name',
      email: 'marker@example.com',
      name: '[PENDING: x] SPECIMEN, NOT A TAX INVOICE',
      providerPaymentId: 'pay_MARKERNAME01',
      issuedAt: '2026-11-28T05:00:00.000Z',
      paidAt: '2026-11-28T04:30:00.000Z',
      timeOfSupply: '2026-11-28T04:30:00.000Z',
    });
    const before = await documentCount(db);
    const result = await storeDocument(db, 'INVOICE', other, {
      legalConfig: TEST_ONLY_LEGAL_CONFIG,
      now: NOW,
    });
    assert.equal(result.created, true);
    assert.equal(await documentCount(db), before + 1);
  });

  it('accepts a complete, placeholder-free configuration', async () => {
    const result = await storeDocument(db, 'INVOICE', invoiceId, {
      legalConfig: TEST_ONLY_LEGAL_CONFIG,
      now: NOW,
    });
    assert.equal(result.created, true);
    assert.ok((await documentCount(db)) >= 1);
  });
});

// Every production source file: the ones that are not tests and not under
// src/test
const productionSources = (): string[] => {
  const out: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory)) {
      const full = path.join(directory, entry);
      if (statSync(full).isDirectory()) {
        if (entry === 'test') continue;
        walk(full);
      } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
        out.push(full);
      }
    }
  };
  walk(srcRoot);
  return out;
};

describe('test configuration stays in tests', () => {
  it('no production file imports from src/test or names the test configuration', () => {
    const offenders = productionSources().filter(file => {
      const text = readFileSync(file, 'utf8');
      return (
        /['"][^'"]*\/test\/[^'"]*['"]/.test(text) ||
        text.includes('TEST_ONLY_LEGAL_CONFIG') ||
        text.includes('documentLegalConfig')
      );
    });
    assert.deepEqual(
      offenders.map(file => path.relative(srcRoot, file)),
      [],
    );
  });

  it('only the document service (and tests) import the storage pipeline that accepts a configuration and a renderer', () => {
    const importers = productionSources().filter(file =>
      /documents\.store(\.js)?['"]/.test(readFileSync(file, 'utf8')),
    );
    assert.deepEqual(
      importers.map(file => path.relative(srcRoot, file)),
      ['modules/finance/documents/documents.service.ts'],
    );
  });

  it('the production configuration holds no value anyone could mistake for approved wording', () => {
    for (const field of Object.values(PRODUCTION_LEGAL_CONFIG)) {
      assert.equal(field.value, null);
    }
  });
});
