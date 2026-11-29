import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';

import {
  FONT_SCRIPTS,
  fontFileName,
  INDIC_SCRIPTS,
  loadDocumentFonts,
  resolveAssetsDirectory,
  RUPEE_CODE_POINT,
} from './fonts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '../../../..');

describe('document fonts', () => {
  it('resolves the assets directory from the TypeScript source layout', () => {
    assert.equal(
      resolveAssetsDirectory(import.meta.url),
      path.join(apiRoot, 'assets'),
    );
  });

  it('resolves the same directory from the compiled dist layout (a dist/ sibling of src/)', () => {
    const fakeDist = pathToFileURL(
      path.join(apiRoot, 'dist/modules/finance/documents/fonts.js'),
    ).href;
    assert.equal(
      resolveAssetsDirectory(fakeDist),
      path.join(apiRoot, 'assets'),
    );
  });

  it('refuses a module location with no package root above it', () => {
    assert.throws(() => resolveAssetsDirectory('file:///nonexistent/x.js'));
  });

  it('loads Noto Sans and the six Indic companions, regular and bold, each with the rupee sign', () => {
    const fonts = loadDocumentFonts();
    assert.deepEqual(
      [...FONT_SCRIPTS],
      [
        'Latin',
        'Devanagari',
        'Tamil',
        'Bengali',
        'Gujarati',
        'Telugu',
        'Gurmukhi',
      ],
    );
    for (const script of FONT_SCRIPTS) {
      const family = script === 'Latin' ? 'NotoSans' : `NotoSans${script}`;
      assert.equal(
        fonts.faces[script].regular.postscriptName,
        `${family}-Regular`,
      );
      assert.equal(fonts.faces[script].bold.postscriptName, `${family}-Bold`);
      assert.ok(fonts.hasGlyph(script, RUPEE_CODE_POINT), `${script} rupee`);
      assert.ok(
        fonts.hasGlyph(script, 'A'.codePointAt(0)!),
        `${script} Latin letter`,
      );
    }
    assert.ok(!fonts.hasGlyph('Latin', 0x4e2d), 'no CJK glyph');
    assert.ok(!fonts.hasGlyph('Latin', 0x0b95), 'Latin has no Tamil letters');
    assert.ok(fonts.hasGlyph('Tamil', 0x0b95), 'Tamil has Tamil letters');
    // loaded once
    assert.equal(loadDocumentFonts(), fonts);
  });

  it('every vendored font is static (no variation axes) and allows embedding', () => {
    const fonts = loadDocumentFonts();
    for (const script of FONT_SCRIPTS) {
      for (const weight of ['regular', 'bold'] as const) {
        const face = fonts.faces[script][weight];
        const font = face.font as unknown as {
          variationAxes?: Record<string, unknown>;
          'OS/2': { fsType: { noEmbedding: boolean; viewOnly: boolean } };
        };
        assert.deepEqual(
          Object.keys(font.variationAxes ?? {}),
          [],
          `${script} ${weight} is static`,
        );
        assert.equal(
          font['OS/2'].fsType.noEmbedding,
          false,
          `${script} ${weight}`,
        );
        assert.equal(
          font['OS/2'].fsType.viewOnly,
          false,
          `${script} ${weight}`,
        );
      }
    }
  });

  it('vendored files match the hashes recorded in SOURCES.txt, and each family ships its licence', () => {
    const dir = path.join(apiRoot, 'assets/fonts');
    const sources = readFileSync(path.join(dir, 'SOURCES.txt'), 'utf8');
    const files = [
      ...FONT_SCRIPTS.flatMap(script => [
        fontFileName(script, 'regular'),
        fontFileName(script, 'bold'),
      ]),
      'OFL.txt',
      ...INDIC_SCRIPTS.map(script => `OFL_${script}.txt`),
    ];
    assert.equal(files.length, 14 + 1 + 6);
    for (const file of files) {
      const hash = createHash('sha256')
        .update(readFileSync(path.join(dir, file)))
        .digest('hex');
      assert.ok(
        sources.includes(`${hash}  ${file}`),
        `${file} sha256 recorded in SOURCES.txt`,
      );
    }
    for (const file of files.filter(name => name.startsWith('OFL'))) {
      const licence = readFileSync(path.join(dir, file), 'utf8');
      assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/, file);
      assert.doesNotMatch(
        licence.split('\n')[0]!,
        /with Reserved Font Name/i,
        `${file} declares no reserved font name`,
      );
    }
  });

  it('works from a real tsc build of the API (dist layout): font files found and a document renders', () => {
    // tsc copies no assets; the compiled code must still find them. Builds
    // into api/build (git-ignored), runs a script against that build.
    const outDir = path.join(apiRoot, 'build');
    rmSync(outDir, { recursive: true, force: true });
    try {
      execFileSync(
        process.execPath,
        [
          path.join(apiRoot, '../node_modules/typescript/bin/tsc'),
          '-p',
          path.join(apiRoot, 'tsconfig.build.json'),
          '--outDir',
          outDir,
        ],
        { cwd: apiRoot, stdio: 'pipe' },
      );
      const compiled = path.join(outDir, 'modules/finance/documents/fonts.js');
      assert.ok(existsSync(compiled), 'compiled fonts.js exists');
      const output = execFileSync(
        process.execPath,
        [
          '-e',
          `import(process.argv[1]).then(m => {
             const f = m.loadDocumentFonts();
             console.log(JSON.stringify([m.resolveAssetsDirectory(), f.faces.Latin.regular.postscriptName, f.faces.Tamil.bold.postscriptName, f.hasGlyph('Devanagari', 0x20B9)]));
           })`,
          pathToFileURL(compiled).href,
        ],
        { cwd: '/', encoding: 'utf8' },
      );
      assert.deepEqual(JSON.parse(output.trim()), [
        path.join(apiRoot, 'assets'),
        'NotoSans-Regular',
        'NotoSansTamil-Bold',
        true,
      ]);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
