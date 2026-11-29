import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { openDatabase, runMigrations } from '../db/client.js';
import { seedCatalogue } from '../db/catalogueSeed.js';
import {
  CREDIT_NOTE_FIXTURES,
  fixtureTotal,
  INVOICE_FIXTURES,
  insertAllDocumentFixtures,
} from './documentFixtures.js';

describe('document fixtures', () => {
  it('are internally consistent and insert through every database guard', async () => {
    for (const f of INVOICE_FIXTURES) {
      assert.equal(
        f.cgstPaise + f.sgstPaise + f.igstPaise,
        fixtureTotal(f) - f.taxablePaise,
      );
    }
    const intra = INVOICE_FIXTURES.find(f => f.key === 'intra')!;
    const parts = CREDIT_NOTE_FIXTURES.filter(f => f.invoiceKey === 'intra');
    assert.equal(
      parts.reduce((sum, p) => sum + fixtureTotal(p), 0),
      fixtureTotal(intra),
      'the two credit notes of the intra-state invoice credit exactly all of it',
    );

    const db = await openDatabase(':memory:');
    try {
      await runMigrations(db);
      await seedCatalogue(db);
      const inserted = await insertAllDocumentFixtures(db);
      assert.deepEqual(
        Object.values(inserted.invoices).map(i => i.invoiceNumber),
        [
          'INV/26-27/000001',
          'INV/26-27/000002',
          'INV/27-28/000001',
          ...Array.from(
            { length: 7 },
            (_, i) => `INV/26-27/${String(i + 3).padStart(6, '0')}`,
          ),
        ],
      );
      assert.deepEqual(
        Object.values(inserted.creditNotes).map(c => c.creditNoteNumber),
        [1, 2, 3, 4].map(n => `CN/26-27/${String(n).padStart(6, '0')}`),
      );
    } finally {
      await db.close();
    }
  });
});
