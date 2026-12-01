// The part of fontkit (a dependency of pdfkit) that document rendering uses:
// glyph coverage, metrics and shaping. fontkit ships no type definitions.
declare module 'fontkit' {
  export type Glyph = { id: number };
  export type Font = {
    postscriptName: string;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    lineGap: number;
    hasGlyphForCodePoint(codePoint: number): boolean;
    layout(text: string): { glyphs: Glyph[] };
  };
  export function create(data: Uint8Array): Font;
}
