import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as fontkit from 'fontkit';

// The fonts documents are drawn with (Noto Sans and its Devanagari, Tamil,
// Bengali, Gujarati, Telugu and Gurmukhi companions, SIL OFL 1.1; see
// api/assets/fonts/SOURCES.txt). tsc copies no assets and production runs
// `node dist/server.js`, so the files are found relative to the API package
// root, which is the nearest ancestor of this module holding a package.json
// in both layouts (api/src/... and api/dist/...).

export const RUPEE_CODE_POINT = 0x20b9;

export const resolveAssetsDirectory = (
  moduleUrl: string = import.meta.url,
): string => {
  let directory = path.dirname(fileURLToPath(moduleUrl));
  for (;;) {
    if (existsSync(path.join(directory, 'package.json'))) {
      return path.join(directory, 'assets');
    }
    const parent = path.dirname(directory);
    if (parent === directory) {
      throw new Error(
        `No package.json above ${moduleUrl}; cannot locate the assets directory`,
      );
    }
    directory = parent;
  }
};

// 'Latin' is Noto Sans itself: Latin, Greek, Cyrillic, digits, punctuation
// and the rupee sign. The rest are the scripts customers write names and
// addresses in.
export const INDIC_SCRIPTS = [
  'Devanagari',
  'Tamil',
  'Bengali',
  'Gujarati',
  'Telugu',
  'Gurmukhi',
] as const;
export type IndicScript = (typeof INDIC_SCRIPTS)[number];
export const FONT_SCRIPTS = ['Latin', ...INDIC_SCRIPTS] as const;
export type FontScript = (typeof FONT_SCRIPTS)[number];
export type FontWeight = 'regular' | 'bold';

export const fontFileName = (script: FontScript, weight: FontWeight): string =>
  `NotoSans${script === 'Latin' ? '' : script}_${weight === 'regular' ? '400Regular' : '700Bold'}.ttf`;

export type LoadedFace = {
  buffer: Buffer;
  postscriptName: string;
  // fontkit's view of the same file: coverage, shaping and metrics
  font: fontkit.Font;
  // Metrics in 1/1000 em, the way pdfkit computes them
  ascender: number;
  descender: number;
  lineGap: number;
};

export type DocumentFonts = {
  faces: Record<FontScript, Record<FontWeight, LoadedFace>>;
  // Does the script's font draw this code point (both weights are checked)?
  hasGlyph: (script: FontScript, codePoint: number) => boolean;
};

let cached: DocumentFonts | null = null;

const loadFace = (directory: string, file: string): LoadedFace => {
  const buffer = readFileSync(path.join(directory, file));
  const font = fontkit.create(buffer);
  const scale = 1000 / font.unitsPerEm;
  return {
    buffer,
    postscriptName: font.postscriptName,
    font,
    ascender: font.ascent * scale,
    descender: font.descent * scale,
    lineGap: font.lineGap * scale,
  };
};

export const loadDocumentFonts = (): DocumentFonts => {
  if (cached) return cached;
  const directory = path.join(resolveAssetsDirectory(), 'fonts');
  const faces = Object.fromEntries(
    FONT_SCRIPTS.map(script => [
      script,
      {
        regular: loadFace(directory, fontFileName(script, 'regular')),
        bold: loadFace(directory, fontFileName(script, 'bold')),
      },
    ]),
  ) as DocumentFonts['faces'];
  cached = {
    faces,
    hasGlyph: (script, codePoint) =>
      faces[script].regular.font.hasGlyphForCodePoint(codePoint) &&
      faces[script].bold.font.hasGlyphForCodePoint(codePoint),
  };
  return cached;
};
