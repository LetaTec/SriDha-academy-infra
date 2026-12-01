import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import type { Database } from '../../../db/client.js';
import type { InsertedFixtures } from '../../../test/documentFixtures.js';
import { GOLDEN_HASHES } from '../../../test/documentGoldenHashes.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import {
  openFixtureDatabase,
  renderFixtures,
} from '../../../test/documentRender.js';
import { PRODUCTION_LEGAL_CONFIG } from './document.legal.js';
import { TEMPLATE_VERSION } from './templateVersion.js';

const sha = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

describe('byte-level golden hashes', () => {
  let db: Database;
  let fx: InsertedFixtures;
  before(async () => {
    ({ db, fx } = await openFixtureDatabase());
  });
  after(async () => {
    await db.close();
  });

  it('every fixture renders to the recorded bytes for this TEMPLATE_VERSION (change the output, bump the version)', async () => {
    const recorded = GOLDEN_HASHES[TEMPLATE_VERSION];
    assert.ok(
      recorded,
      `No golden hashes for TEMPLATE_VERSION ${TEMPLATE_VERSION}: run \`npx tsx src/test/documentExamples.ts --hashes\` and add them to src/test/documentGoldenHashes.ts`,
    );
    const actual: Record<string, string> = {};
    for (const [mode, legal] of [
      ['ISSUE', TEST_ONLY_LEGAL_CONFIG],
      ['SPECIMEN', PRODUCTION_LEGAL_CONFIG],
    ] as const) {
      const rendered = await renderFixtures(db, fx, mode, legal);
      for (const [key, doc] of Object.entries(rendered)) {
        actual[`${key}:${mode}`] = sha(doc.bytes);
      }
    }
    assert.deepEqual(
      Object.keys(actual).sort(),
      Object.keys(recorded).sort(),
      'the set of fixtures matches the recorded set',
    );
    for (const [key, hash] of Object.entries(actual)) {
      assert.equal(
        hash,
        recorded[key],
        `${key}: the rendered bytes changed but TEMPLATE_VERSION is still ${TEMPLATE_VERSION}. Bump it and regenerate the hashes (see documentGoldenHashes.ts).`,
      );
    }
  });
});
