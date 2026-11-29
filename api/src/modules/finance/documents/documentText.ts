import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import {
  INDIC_SCRIPTS,
  loadDocumentFonts,
  type FontScript,
  type IndicScript,
} from './fonts.js';

// Everything done to untrusted customer text before it is drawn.
//
// 1. Sanitising removes characters that are invisible or that reorder what
//    is shown (bidirectional controls, zero-width and other default-ignorable
//    format characters) and turns controls and odd spaces into plain spaces.
//    This changes how the text is laid out, never what a reader sees.
// 2. Every remaining character is assigned to a font: Noto Sans for Latin,
//    Greek, Cyrillic, digits, punctuation and the rupee sign, or the Noto
//    font of the Indic script it belongs to.
// 3. A character no font draws is NEVER replaced (no "?"): the document is
//    refused with DOCUMENT_UNSUPPORTED_CHARACTERS, because a legal record
//    must not state something other than what the customer gave.
//
// Amounts, numbers, dates and identifiers are not customer text: they are
// built from integers and validated formats and drawn as they are built.

export { INDIC_SCRIPTS };

const ZERO_WIDTH_NON_JOINER = 0x200c;
const ZERO_WIDTH_JOINER = 0x200d;

const INDIC_PATTERNS = INDIC_SCRIPTS.map(
  script => [script, new RegExp(`^\\p{Script=${script}}$`, 'u')] as const,
);

const indicScriptOf = (char: string): IndicScript | null => {
  for (const [script, pattern] of INDIC_PATTERNS) {
    if (pattern.test(char)) return script;
  }
  return null;
};

const IGNORABLE = /^\p{Default_Ignorable_Code_Point}$/u;
const SPACE_LIKE = /^[\p{Cc}\p{Zs}\p{Zl}\p{Zp}]$/u;
const NEUTRAL = /^[\p{Script=Common}\p{Script=Inherited}]$/u;

export const sanitizeText = (input: string): string => {
  const chars = Array.from(input.normalize('NFC'));
  let out = '';
  let previousScript: IndicScript | null = null;
  chars.forEach((char, index) => {
    const codePoint = char.codePointAt(0)!;
    if (
      codePoint === ZERO_WIDTH_JOINER ||
      codePoint === ZERO_WIDTH_NON_JOINER
    ) {
      // Meaningful inside an Indic word (conjuncts, Bengali and Devanagari
      // spelling), invisible and pointless anywhere else
      const next = chars[index + 1];
      if (
        previousScript !== null &&
        next !== undefined &&
        indicScriptOf(next) === previousScript
      ) {
        out += char;
      }
      return;
    }
    if (IGNORABLE.test(char)) return;
    if (SPACE_LIKE.test(char)) {
      out += ' ';
      previousScript = null;
      return;
    }
    out += char;
    previousScript =
      indicScriptOf(char) ?? (NEUTRAL.test(char) ? previousScript : null);
  });
  return out;
};

const OTHER_SCRIPTS = [
  'Han',
  'Arabic',
  'Hebrew',
  'Hangul',
  'Hiragana',
  'Katakana',
  'Thai',
  'Lao',
  'Khmer',
  'Myanmar',
  'Tibetan',
  'Mongolian',
  'Malayalam',
  'Kannada',
  'Oriya',
  'Sinhala',
  'Armenian',
  'Georgian',
  'Ethiopic',
  'Syriac',
  'Thaana',
].map(name => [name, new RegExp(`^\\p{Script=${name}}$`, 'u')] as const);

// Names a script (or a kind of character) without quoting the text
const describeUnsupported = (char: string): string => {
  for (const [name, pattern] of OTHER_SCRIPTS) {
    if (pattern.test(char)) return name;
  }
  if (/^\p{S}$/u.test(char)) return 'Symbol';
  if (/^\p{Co}$/u.test(char)) return 'PrivateUse';
  return 'Other';
};

// The font that draws `char`, or null when none does. A character that
// belongs to no script in particular (space, digit, punctuation, the rupee
// sign, a danda) stays with the font of the text around it when that font
// has it, so that a Tamil address is not chopped into a run per space.
const fontFor = (
  char: string,
  current: FontScript | null,
): FontScript | null => {
  const fonts = loadDocumentFonts();
  const codePoint = char.codePointAt(0)!;
  const own = indicScriptOf(char);
  if (own) return fonts.hasGlyph(own, codePoint) ? own : null;
  if (NEUTRAL.test(char)) {
    if (current && fonts.hasGlyph(current, codePoint)) return current;
    if (fonts.hasGlyph('Latin', codePoint)) return 'Latin';
    return (
      INDIC_SCRIPTS.find(script => fonts.hasGlyph(script, codePoint)) ?? null
    );
  }
  return fonts.hasGlyph('Latin', codePoint) ? 'Latin' : null;
};

export type TextRun = { script: FontScript; text: string };

type Segmented = {
  runs: TextRun[];
  unsupported: { count: number; scripts: string[] };
};

const segment = (clean: string): Segmented => {
  const runs: TextRun[] = [];
  const scripts = new Set<string>();
  let count = 0;
  let current: FontScript | null = null;
  for (const char of clean) {
    const script = fontFor(char, current);
    if (script === null) {
      count += 1;
      scripts.add(describeUnsupported(char));
      continue;
    }
    current = script;
    const last = runs.at(-1);
    if (last && last.script === script) last.text += char;
    else runs.push({ script, text: char });
  }
  return { runs, unsupported: { count, scripts: [...scripts].sort() } };
};

// How many characters of `input` no font can draw, and which scripts (or
// kinds of character) they belong to; the characters themselves are not
// reported because they are customer text
export const findUnsupportedCharacters = (
  input: string,
): { count: number; scripts: string[] } =>
  segment(sanitizeText(input)).unsupported;

export const unsupportedCharactersError = (
  unsupported: { count: number; scripts: string[] },
  field?: string,
): DocumentError =>
  new DocumentError(
    DOCUMENT_ERROR.unsupportedCharacters,
    `${field ?? 'A text value'} contains ${unsupported.count} character(s) the document fonts cannot draw (${unsupported.scripts.join(', ')}); the document is refused rather than printed with a substitute`,
    { ...(field ? { field } : {}), ...unsupported },
  );

export const assertTextSupported = (input: string, field: string): void => {
  const unsupported = findUnsupportedCharacters(input);
  if (unsupported.count > 0)
    throw unsupportedCharactersError(unsupported, field);
};

// Splits already sanitised text into runs drawn with one font each
export const segmentRuns = (clean: string): TextRun[] => {
  const { runs, unsupported } = segment(clean);
  if (unsupported.count > 0) throw unsupportedCharactersError(unsupported);
  return runs;
};
