import PDFDocument from 'pdfkit';

import {
  sanitizeText,
  segmentRuns,
  unsupportedCharactersError,
  type TextRun,
} from './documentText.js';
import {
  FONT_SCRIPTS,
  loadDocumentFonts,
  type FontScript,
  type FontWeight,
} from './fonts.js';

// A small drawing layer over pdfkit. EVERY string on a document goes
// through text() / measure(), which (1) sanitises it and gives each stretch
// of it the font of its script (Latin, Devanagari, Tamil, Bengali,
// Gujarati, Telugu, Gurmukhi), refusing with a typed error, never a
// substitute character, when a character has no font, (2) wraps and aligns
// it, (3) records the exact string drawn so tests can compare the page with
// the database, and (4) keeps output deterministic (fixed metadata, no
// random identifiers; pdfkit derives the file ID from the metadata, and
// streams are not compressed because the platform zlib differs between
// Node versions).

export const PAGE = {
  width: 595.28,
  height: 841.89,
  marginX: 40,
  top: 60,
  // Last y a page body may reach; the footer sits below it
  bottom: 796,
} as const;

export const CONTENT_WIDTH = PAGE.width - PAGE.marginX * 2;

export const THEME = {
  ink: '#252823',
  muted: '#55564f',
  green: '#20392f',
  gold: '#b69a5a',
  ivory: '#f7f5ef',
  rule: '#d9d4c4',
  danger: '#9b3b2f',
  white: '#ffffff',
} as const;

export type TextStyle = {
  size?: number;
  bold?: boolean;
  color?: string;
  align?: 'left' | 'right' | 'center';
  lineGap?: number;
};

export type DocumentMetadata = {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  // The document's own issue time: never the render time
  issuedAt: Date;
};

type Piece = TextRun & { width: number };
type Line = { pieces: Piece[]; width: number; ascent: number; height: number };

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

const faceName = (script: FontScript, weight: FontWeight): string =>
  `${script}-${weight}`;

export class PdfCanvas {
  readonly doc: InstanceType<typeof PDFDocument>;
  readonly drawn: string[] = [];
  y: number = PAGE.top;
  private readonly chunks: Buffer[] = [];
  private readonly finished: Promise<Buffer>;

  constructor(metadata: DocumentMetadata) {
    const fonts = loadDocumentFonts();
    const info = {
      Title: this.cleanMetadata(metadata.title),
      Author: this.cleanMetadata(metadata.author),
      Subject: this.cleanMetadata(metadata.subject),
      Keywords: this.cleanMetadata(metadata.keywords),
      Creator: 'SriDha Academy document engine',
      Producer: 'SriDha Academy document engine',
      CreationDate: metadata.issuedAt,
      ModDate: metadata.issuedAt,
    };
    this.doc = new PDFDocument({
      size: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      bufferPages: true,
      // Streams are stored uncompressed: the platform's zlib is not the same
      // program on every Node version, so compressed bytes (and the stored
      // sha256) would differ between versions. The fonts are subset.
      compress: false,
      pdfVersion: '1.7',
      info,
    });
    for (const script of FONT_SCRIPTS) {
      for (const weight of ['regular', 'bold'] as const) {
        this.doc.registerFont(
          faceName(script, weight),
          fonts.faces[script][weight].buffer,
        );
      }
    }
    this.finished = new Promise<Buffer>((resolve, reject) => {
      this.doc.on('data', (chunk: Buffer) => this.chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
  }

  private cleanMetadata(value: string): string {
    const clean = sanitizeText(value);
    segmentRuns(clean);
    return clean;
  }

  private select(script: FontScript, style: TextStyle): void {
    this.doc
      .font(faceName(script, style.bold ? 'bold' : 'regular'))
      .fontSize(style.size ?? 9)
      .fillColor(style.color ?? THEME.ink);
  }

  private widthOf(run: TextRun, style: TextStyle): number {
    this.select(run.script, style);
    return this.doc.widthOfString(run.text);
  }

  // A glyph id 0 is the font's "missing" box: shaping produced something
  // the font cannot draw, so the text is refused like any unsupported text
  private assertShapable(run: TextRun): void {
    const faces = loadDocumentFonts().faces[run.script];
    for (const face of [faces.regular, faces.bold]) {
      if (face.font.layout(run.text).glyphs.some(glyph => glyph.id === 0)) {
        throw unsupportedCharactersError({ count: 1, scripts: ['NoGlyph'] });
      }
    }
  }

  // Sanitises, assigns fonts, wraps to `width` (never when `oneLine`) and
  // measures; draws nothing
  private layout(
    input: string,
    width: number,
    style: TextStyle,
    oneLine: boolean,
  ): { clean: string; lines: Line[] } {
    const clean = sanitizeText(input);
    const runs = segmentRuns(clean);
    for (const run of runs) this.assertShapable(run);

    // Words and the spaces between them, as pieces
    type Item = { space: boolean; pieces: Piece[]; width: number };
    const items: Item[] = [];
    for (const run of runs) {
      for (const part of run.text.split(/( +)/)) {
        if (part === '') continue;
        const space = part[0] === ' ';
        const piece: Piece = {
          script: run.script,
          text: part,
          width: this.widthOf({ script: run.script, text: part }, style),
        };
        const last = items.at(-1);
        if (last && last.space === space) {
          last.pieces.push(piece);
          last.width += piece.width;
        } else {
          items.push({ space, pieces: [piece], width: piece.width });
        }
      }
    }

    const size = style.size ?? 9;
    const gap = style.lineGap ?? 1.5;
    const fonts = loadDocumentFonts();
    const finish = (pieces: Piece[]): Line => {
      let ascent = 0;
      let height = 0;
      for (const piece of pieces) {
        const face = fonts.faces[piece.script][style.bold ? 'bold' : 'regular'];
        ascent = Math.max(ascent, (face.ascender * size) / 1000);
        height = Math.max(
          height,
          ((face.ascender - face.descender) * size) / 1000,
        );
      }
      return {
        pieces,
        width: pieces.reduce((sum, piece) => sum + piece.width, 0),
        ascent,
        height: height + gap,
      };
    };

    if (items.length === 0) return { clean, lines: [] };
    if (oneLine) {
      return { clean, lines: [finish(items.flatMap(item => item.pieces))] };
    }

    // A word wider than the box is broken between grapheme clusters
    const breakWord = (word: Item): Piece[][] => {
      const lines: Piece[][] = [[]];
      let used = 0;
      for (const piece of word.pieces) {
        for (const { segment } of graphemes.segment(piece.text)) {
          const w = this.widthOf(
            { script: piece.script, text: segment },
            style,
          );
          if (used + w > width && used > 0) {
            lines.push([]);
            used = 0;
          }
          const current = lines.at(-1)!;
          const last = current.at(-1);
          if (last && last.script === piece.script) {
            last.text += segment;
            last.width += w;
          } else {
            current.push({ script: piece.script, text: segment, width: w });
          }
          used += w;
        }
      }
      return lines;
    };

    const lines: Line[] = [];
    let current: Piece[] = [];
    let used = 0;
    let pendingSpace: Item | null = null;
    for (const item of items) {
      if (item.space) {
        // Spaces at the start of a wrapped line are dropped
        if (current.length > 0 || lines.length === 0) pendingSpace = item;
        continue;
      }
      const spaceWidth = pendingSpace?.width ?? 0;
      if (current.length > 0 && used + spaceWidth + item.width > width) {
        lines.push(finish(current));
        current = [];
        used = 0;
        pendingSpace = null;
      }
      // Leading spaces are kept (only at the very start of the text) unless
      // they would push a word that fits on its own over the edge
      if (pendingSpace && (current.length > 0 || lines.length === 0)) {
        if (current.length > 0 || item.width <= width) {
          current.push(...pendingSpace.pieces);
          used += pendingSpace.width;
        }
      }
      pendingSpace = null;
      if (item.width > width && used === 0) {
        const broken = breakWord(item);
        broken.slice(0, -1).forEach(pieces => lines.push(finish(pieces)));
        current = broken.at(-1)!;
        used = current.reduce((sum, piece) => sum + piece.width, 0);
      } else {
        current.push(...item.pieces);
        used += item.width;
      }
    }
    if (current.length > 0) lines.push(finish(current));
    return { clean, lines };
  }

  // Height of `str` wrapped to `width`
  measure(str: string, width: number, style: TextStyle = {}): number {
    const { lines } = this.layout(str, width, style, false);
    return lines.reduce((sum, line) => sum + line.height, 0);
  }

  private drawLine(
    line: Line,
    x: number,
    top: number,
    width: number,
    style: TextStyle,
  ): void {
    const size = style.size ?? 9;
    const fonts = loadDocumentFonts();
    const align = style.align ?? 'left';
    let cursor =
      align === 'right'
        ? x + width - line.width
        : align === 'center'
          ? x + (width - line.width) / 2
          : x;
    const baseline = top + line.ascent;
    for (const piece of line.pieces) {
      const face = fonts.faces[piece.script][style.bold ? 'bold' : 'regular'];
      this.select(piece.script, style);
      // pdfkit places text by its top edge: derive it from the shared
      // baseline so runs in different fonts sit on one line
      this.doc.text(
        piece.text,
        cursor,
        baseline - (face.ascender * size) / 1000,
        { lineBreak: false },
      );
      cursor += piece.width;
    }
  }

  // Draws wrapped text; returns its height. `oneLine` never wraps (used for
  // amounts, which are never truncated or broken)
  text(
    str: string,
    x: number,
    y: number,
    width: number,
    style: TextStyle = {},
    oneLine = false,
  ): number {
    const { clean, lines } = this.layout(str, width, style, oneLine);
    this.drawn.push(clean);
    let top = y;
    for (const line of lines) {
      this.drawLine(line, x, top, width, style);
      top += line.height;
    }
    return lines.reduce((sum, line) => sum + line.height, 0);
  }

  // Draws wrapped text from the current y that may run over several pages:
  // before a line that would pass the bottom of the page, `nextPage` starts
  // a new one (and sets y). Nothing is cut off. Leaves y below the text.
  //
  // `keepWithBelow` is the height of what follows and must not be left
  // alone on a page: the last two lines are moved to the next page together
  // when it would not fit under them.
  flow(
    str: string,
    x: number,
    width: number,
    style: TextStyle,
    nextPage: () => void,
    keepWithBelow = 0,
  ): void {
    const { clean, lines } = this.layout(str, width, style, false);
    this.drawn.push(clean);
    const tail = Math.min(2, lines.length);
    let tailChecked = false;
    lines.forEach((line, index) => {
      let needed = line.height;
      if (!tailChecked && index >= lines.length - tail) {
        tailChecked = true;
        needed = lines
          .slice(index)
          .reduce((sum, item) => sum + item.height, keepWithBelow);
      }
      if (this.y + needed > PAGE.bottom) nextPage();
      this.drawLine(line, x, this.y, width, style);
      this.y += line.height;
    });
  }

  rule(
    x1: number,
    y: number,
    x2: number,
    color: string = THEME.rule,
    width = 0.6,
  ): void {
    this.doc
      .save()
      .lineWidth(width)
      .strokeColor(color)
      .moveTo(x1, y)
      .lineTo(x2, y)
      .stroke()
      .restore();
  }

  box(
    x: number,
    y: number,
    w: number,
    h: number,
    options: { fill?: string; stroke?: string; lineWidth?: number } = {},
  ): void {
    this.doc.save();
    if (options.fill) this.doc.rect(x, y, w, h).fill(options.fill);
    if (options.stroke) {
      this.doc
        .lineWidth(options.lineWidth ?? 0.6)
        .strokeColor(options.stroke)
        .rect(x, y, w, h)
        .stroke();
    }
    this.doc.restore();
  }

  addPage(): void {
    this.doc.addPage({
      size: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    this.y = PAGE.top;
  }

  pageCount(): number {
    return this.doc.bufferedPageRange().count;
  }

  // Ends the document and returns its bytes
  async finish(): Promise<Buffer> {
    this.doc.end();
    return this.finished;
  }
}
