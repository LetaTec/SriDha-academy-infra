import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { PRODUCTION_LEGAL_CONFIG } from '../modules/finance/documents/document.legal.js';
import { TEMPLATE_VERSION } from '../modules/finance/documents/templateVersion.js';
import { TEST_ONLY_LEGAL_CONFIG } from './documentLegalConfig.js';
import { openFixtureDatabase, renderFixtures } from './documentRender.js';

// TEST ONLY (never imported by production code; src/test is not built).
// Renders the fixed fixtures as example PDFs, or prints their golden hashes.
//
//   npx tsx src/test/documentExamples.ts --out <directory>
//   npx tsx src/test/documentExamples.ts --hashes
//
// Specimen files carry a banner and "[PENDING: ...]" markers. The
// "TEST-ONLY-ISSUE-MODE" files are drawn with invented wording
// (documentLegalConfig.ts, marked "(invented)") and are NOT valid tax documents.

const sha = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

const main = async () => {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out');
  const outDir = outIndex >= 0 ? args[outIndex + 1] : null;
  const printHashes = args.includes('--hashes');
  if (!outDir && !printHashes) {
    throw new Error('Pass --out <directory> and/or --hashes');
  }

  const { db, fx } = await openFixtureDatabase();
  try {
    const specimen = await renderFixtures(
      db,
      fx,
      'SPECIMEN',
      PRODUCTION_LEGAL_CONFIG,
    );
    const issued = await renderFixtures(
      db,
      fx,
      'ISSUE',
      TEST_ONLY_LEGAL_CONFIG,
    );

    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      for (const [key, doc] of Object.entries(specimen)) {
        const file = path.join(outDir, `SPECIMEN-${key.replace(':', '-')}.pdf`);
        writeFileSync(file, doc.bytes);
        console.log(file);
      }
      for (const [key, doc] of Object.entries(issued)) {
        const file = path.join(
          outDir,
          `TEST-ONLY-ISSUE-MODE-${key.replace(':', '-')}.pdf`,
        );
        writeFileSync(file, doc.bytes);
        console.log(file);
      }
    }

    if (printHashes) {
      const lines: string[] = [];
      for (const [mode, docs] of [
        ['ISSUE', issued],
        ['SPECIMEN', specimen],
      ] as const) {
        for (const [key, doc] of Object.entries(docs)) {
          lines.push(`    '${key}:${mode}': '${sha(doc.bytes)}',`);
        }
      }
      console.log(`  '${TEMPLATE_VERSION}': {\n${lines.join('\n')}\n  },`);
    }
  } finally {
    await db.close();
  }
};

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
