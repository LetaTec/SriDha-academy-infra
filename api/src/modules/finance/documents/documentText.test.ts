import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import {
  assertTextSupported,
  findUnsupportedCharacters,
  INDIC_SCRIPTS,
  sanitizeText,
  segmentRuns,
} from './documentText.js';
import { loadDocumentFonts } from './fonts.js';

// Names and addresses in each supported script (invented, but real words so
// that conjuncts, reordering vowel signs and virama sequences are present)
const SAMPLES: Record<(typeof INDIC_SCRIPTS)[number], string> = {
  Devanagari: 'सुनीता क्षत्रिय, श्री निवास 12/B, मुंबई',
  Tamil: 'கிருஷ்ணமூர்த்தி, 7 காந்தி தெரு, சென்னை',
  Bengali: 'রবীন্দ্রনাথ ঠাকুর, ১২ পার্ক স্ট্রিট, কলকাতা',
  Gujarati: 'પટેલ ક્ષત્રિય, ૧૨ ગાંધી રોડ, અમદાવાદ',
  Telugu: 'శ్రీనివాస్ రెడ్డి, 12 గాంధీ రోడ్, హైదరాబాద్',
  Gurmukhi: 'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ, 12 ਮਾਲ ਰੋਡ, ਅੰਮ੍ਰਿਤਸਰ',
};

describe('sanitizeText: invisible and bidirectional characters', () => {
  it('removes bidi controls and other invisible formatting without leaving a "?"', () => {
    const hostile =
      'A\u202Eb\u202Ac\u202Bd\u202De\u202Cf\u2066g\u2067h\u2068i\u2069j\u200Ek\u200Fl\u061Cm';
    assert.equal(sanitizeText(hostile), 'Abcdefghijklm');
    assert.equal(
      sanitizeText('x\u200By\u2060z\uFEFFw\u00ADv\u034Fu\u180Et\u2061s\u2062r'),
      'xyzwvutsr',
    );
    // tag characters and variation selectors are invisible too
    assert.equal(sanitizeText('a\u{E0041}\u{E007F}b\uFE0Fc'), 'abc');
    // nothing that survives is a format character
    assert.doesNotMatch(sanitizeText(hostile), /\p{Cf}/u);
  });

  it('turns controls, tabs, line and paragraph separators and odd spaces into one space each', () => {
    assert.equal(
      sanitizeText('a\nb\tc\u0000d\u2028e\u2029f\u00A0g\u2003h\u0085i'),
      'a b c d e f g h i',
    );
  });

  it('keeps joiners only inside an Indic word, drops them anywhere else', () => {
    assert.equal(sanitizeText('क\u200Dष'), 'क\u200Dष');
    assert.equal(sanitizeText('க\u200Cஷ'), 'க\u200Cஷ');
    assert.equal(sanitizeText('a\u200Db'), 'ab');
    assert.equal(sanitizeText('\u200Dक'), 'क');
    assert.equal(sanitizeText('क\u200D'), 'क');
    // a joiner between two different scripts is not "inside" one script
    assert.equal(sanitizeText('க\u200Dक'), 'கक');
  });

  it('normalises to NFC', () => {
    assert.equal(sanitizeText('é'), 'é');
  });

  it('cannot alter or hide a financial amount: an amount-shaped customer name stays text and amounts are never routed through it', () => {
    // The sanitiser removes the override characters, so the "amount" text
    // reads in the order it was written
    assert.equal(
      sanitizeText('Total \u202E₹1,00,000.00\u202C due'),
      'Total ₹1,00,000.00 due',
    );
    // it never invents or removes digits, separators or the rupee sign
    const amount = '₹99,99,999.99';
    assert.equal(sanitizeText(amount), amount);
    assert.equal(sanitizeText('INV/26-27/000001'), 'INV/26-27/000001');
    assert.equal(sanitizeText('33AABCS1234F1Z5'), '33AABCS1234F1Z5');
  });
});

describe('unsupported characters are reported, never replaced', () => {
  it('reports scripts the fonts cannot draw (count and script names only)', () => {
    const found = findUnsupportedCharacters('Asha 中文 😀 مرحبا שלום ക്ക');
    assert.ok(found.count > 0);
    for (const script of ['Han', 'Arabic', 'Hebrew', 'Malayalam']) {
      assert.ok(found.scripts.includes(script), `${script} reported`);
    }
    assert.ok(found.scripts.includes('Symbol'), 'emoji reported as a symbol');
  });

  it('reports nothing for Latin, digits, punctuation and the rupee sign', () => {
    assert.deepEqual(
      findUnsupportedCharacters("Asha O'Brien-Verma, 12/B ₹ & Co."),
      {
        count: 0,
        scripts: [],
      },
    );
  });

  it('assertTextSupported throws a typed error that names the field and never carries the customer text', () => {
    assert.doesNotThrow(() =>
      assertTextSupported('Asha Verma', 'recipient_name'),
    );
    try {
      assertTextSupported('Priya 中', 'recipient_name');
      assert.fail('should have thrown');
    } catch (error) {
      assert.ok(error instanceof DocumentError);
      assert.equal(error.code, DOCUMENT_ERROR.unsupportedCharacters);
      assert.equal(error.details.field, 'recipient_name');
      assert.equal(error.details.count, 1);
      assert.ok(!JSON.stringify(error.details).includes('Priya'));
      assert.ok(!error.message.includes('Priya'));
    }
  });

  it('a character removed as invisible is not "unsupported"; a lone unassigned or private-use one is', () => {
    assert.equal(findUnsupportedCharacters('a\u202Eb').count, 0);
    assert.equal(findUnsupportedCharacters('ab').count, 1);
    assert.equal(findUnsupportedCharacters('a͸b').count, 1);
  });
});

describe('segmentRuns: one font per run', () => {
  it('splits mixed text by script and keeps spaces and digits with the run they follow', () => {
    assert.deepEqual(segmentRuns('Asha அருண் 12/B'), [
      { script: 'Latin', text: 'Asha ' },
      { script: 'Tamil', text: 'அருண் 12/' },
      { script: 'Latin', text: 'B' },
    ]);
  });

  it('a danda stays with the script of the text before it, and with Latin when there is none', () => {
    assert.deepEqual(segmentRuns('सुनीता । a'), [
      { script: 'Devanagari', text: 'सुनीता । ' },
      { script: 'Latin', text: 'a' },
    ]);
    assert.deepEqual(segmentRuns('a । b'), [
      { script: 'Latin', text: 'a । b' },
    ]);
  });

  it('draws pure Latin text as one Latin run', () => {
    assert.deepEqual(segmentRuns('Plain text, ₹10,000.00'), [
      { script: 'Latin', text: 'Plain text, ₹10,000.00' },
    ]);
  });

  it('refuses unsupported characters with the typed error', () => {
    assert.throws(
      () => segmentRuns('abc 中'),
      (error: unknown) =>
        error instanceof DocumentError &&
        error.code === DOCUMENT_ERROR.unsupportedCharacters,
    );
  });

  for (const script of INDIC_SCRIPTS) {
    it(`${script}: a sample name and address is supported and drawn in the ${script} font`, () => {
      const sample = SAMPLES[script];
      assert.deepEqual(findUnsupportedCharacters(sample), {
        count: 0,
        scripts: [],
      });
      const runs = segmentRuns(sanitizeText(sample));
      assert.ok(runs.some(run => run.script === script));
      assert.equal(runs.map(run => run.text).join(''), sanitizeText(sample));
    });
  }
});

describe('font coverage of every supported script', () => {
  const fonts = loadDocumentFonts();
  // Letters, marks and digits the Unicode Standard assigns to the script that
  // the vendored Noto font does not draw. Recorded in
  // assets/fonts/SOURCES.txt; anything not listed here must be covered.
  const KNOWN_GAPS: Record<string, number[]> = { Telugu: [0x0c5c] };

  for (const script of INDIC_SCRIPTS) {
    it(`${script}: both weights cover every assigned letter, mark and digit (known gaps aside)`, () => {
      const re = new RegExp(`^\\p{Script=${script}}$`, 'u');
      const missing: string[] = [];
      let assigned = 0;
      for (let cp = 0; cp < 0x10000; cp += 1) {
        const char = String.fromCodePoint(cp);
        if (re.test(char) && /[\p{L}\p{M}\p{N}]/u.test(char)) {
          assigned += 1;
          if (!fonts.hasGlyph(script, cp)) missing.push(cp.toString(16));
        }
      }
      assert.ok(assigned > 50, `${script}: found its characters`);
      assert.deepEqual(
        missing,
        (KNOWN_GAPS[script] ?? []).map(cp => cp.toString(16)),
      );
    });

    it(`${script}: the font also draws the joiners, the danda and the digits used next to it`, () => {
      for (const cp of [0x200c, 0x200d, 0x0964, 0x0965, 0x20, 0x30, 0x39]) {
        assert.ok(fonts.hasGlyph(script, cp), `U+${cp.toString(16)}`);
      }
    });
  }
});
