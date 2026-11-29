import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

// Test-only code must never reach production: the PDF text extractor
// (a devDependency), the test legal configuration and the fixtures are
// imported only by tests, and the render path never writes financial rows.

const srcRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

const sourceFiles = (directory: string): string[] =>
  readdirSync(directory).flatMap(name => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith('.ts') ? [full] : [];
  });

const productionFiles = sourceFiles(srcRoot).filter(
  file =>
    !file.endsWith('.test.ts') && !file.includes(`${path.sep}test${path.sep}`),
);

describe('production code isolation', () => {
  it('never imports the extractor, the test directory or the test legal configuration', () => {
    for (const file of productionFiles) {
      const text = readFileSync(file, 'utf8');
      assert.ok(!/from 'unpdf/.test(text), `${file} imports unpdf`);
      assert.ok(
        !/['"/]test\/[A-Za-z]/.test(text.replace(/\/\/.*$/gm, '')),
        `${file} imports from the test directory`,
      );
      assert.ok(
        !text.includes('TEST_ONLY_LEGAL_CONFIG'),
        `${file} uses the test legal configuration`,
      );
    }
  });

  it('the document modules never write to financial tables', () => {
    const documentsDirectory = path.join(srcRoot, 'modules/finance/documents');
    for (const file of productionFiles.filter(f =>
      f.startsWith(documentsDirectory),
    )) {
      const sql = readFileSync(file, 'utf8');
      assert.ok(
        !/(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(invoices|credit_notes|payments|payment_refunds|payment_tax_snapshots|invoice_sequences|credit_note_sequences)\b/i.test(
          sql,
        ),
        `${file} writes a financial table`,
      );
    }
  });

  it('pdfkit and fontkit are runtime dependencies, unpdf is a devDependency', () => {
    const pkg = JSON.parse(
      readFileSync(path.resolve(srcRoot, '../package.json'), 'utf8'),
    );
    assert.ok(pkg.dependencies.pdfkit);
    assert.ok(pkg.dependencies.fontkit);
    assert.ok(!pkg.devDependencies.pdfkit);
    assert.ok(pkg.devDependencies.unpdf);
    assert.ok(!pkg.dependencies.unpdf);
  });
});
