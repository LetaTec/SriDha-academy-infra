import { extractText, getDocumentProxy, getMeta } from 'unpdf';

// TEST ONLY: reads a PDF back (text per page, page sizes, metadata) so tests
// can compare what a document says with the database. Never imported by
// production code (api/src/test is excluded from the build); unpdf is a
// devDependency.

export type ExtractedPdf = {
  pages: string[];
  // Pages joined, whitespace collapsed, zero-width marks removed
  text: string;
  pageSizes: Array<[number, number]>;
  info: Record<string, unknown>;
};

const normalise = (value: string) =>
  value.replaceAll('\u200B', '').replace(/\s+/g, ' ').trim();

export const extractPdf = async (bytes: Uint8Array): Promise<ExtractedPdf> => {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  {
    const { text } = await extractText(pdf, { mergePages: false });
    const pageSizes: Array<[number, number]> = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const [x0, y0, x1, y1] = page.view;
      pageSizes.push([x1 - x0, y1 - y0]);
    }
    const meta = await getMeta(pdf);
    const pages = (text as string[]).map(normalise);
    return {
      pages,
      text: normalise(pages.join(' ')),
      pageSizes,
      info: (meta.info ?? {}) as unknown as Record<string, unknown>,
    };
  }
};

// True when `needle` appears in the extracted text as written (whitespace
// collapsed on both sides)
export const hasText = (extracted: ExtractedPdf, needle: string): boolean =>
  extracted.text.includes(normalise(needle));

const INDIC =
  /[\p{Script=Devanagari}\p{Script=Tamil}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Telugu}\p{Script=Gurmukhi}]/u;
const lettersOf = (value: string): string =>
  Array.from(value.normalize('NFC'))
    .filter(char => /\p{L}|\p{N}/u.test(char))
    .sort()
    .join('');

// Like hasText, but for text in Indian scripts. A PDF stores glyphs, not
// text: what a reader gives back for a word may list a vowel sign before
// its consonant (the order it is drawn in) and may carry conjunct glyphs as
// extra marks. So an Indic word is matched by its letters and digits,
// whatever their order, against the words on the page; every other word
// must appear exactly.
export const hasTextAnyGlyphOrder = (
  extracted: ExtractedPdf,
  needle: string,
): boolean => {
  if (hasText(extracted, needle)) return true;
  const pageWords = extracted.text.split(/\s+/);
  return needle
    .split(/\s+/)
    .filter(word => word.length > 0)
    .every(word =>
      INDIC.test(word)
        ? pageWords.some(candidate => lettersOf(candidate) === lettersOf(word))
        : extracted.text.includes(word),
    );
};
