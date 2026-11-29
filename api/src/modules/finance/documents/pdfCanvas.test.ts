import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { extractPdf } from '../../../test/pdfText.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { PdfCanvas } from './pdfCanvas.js';

const canvas = () =>
  new PdfCanvas({
    title: 'T',
    author: 'A',
    subject: 'S',
    keywords: 'K',
    issuedAt: new Date('2026-11-20T05:00:00Z'),
  });

const isUnsupported = (error: unknown) =>
  error instanceof DocumentError &&
  error.code === DOCUMENT_ERROR.unsupportedCharacters;

describe('PdfCanvas text safety', () => {
  it('refuses a character no font draws instead of printing "?"', async () => {
    const c = canvas();
    assert.throws(() => c.text('Asha 中文 Verma', 40, 100, 300), isUnsupported);
    assert.throws(() => c.measure('Asha 😀', 300), isUnsupported);
    assert.deepEqual(c.drawn, [], 'nothing was recorded as drawn');
    const bytes = await (async () => {
      c.text('fine', 40, 100, 300);
      return c.finish();
    })();
    const text = (await extractPdf(bytes)).text;
    assert.ok(!text.includes('?'), 'no substitute character on the page');
  });

  it('refuses unsupported characters in the document metadata too', () => {
    assert.throws(
      () =>
        new PdfCanvas({
          title: 'Invoice 中',
          author: 'A',
          subject: 'S',
          keywords: 'K',
          issuedAt: new Date('2026-11-20T05:00:00Z'),
        }),
      isUnsupported,
    );
  });

  it('removes bidi controls and invisible characters, turns controls into spaces, and records what was drawn', async () => {
    const c = canvas();
    c.text('a\u202Eb\u200Bc\nd\te', 40, 100, 300);
    assert.deepEqual(c.drawn, ['abc d e']);
    await c.finish();
  });

  it('wraps a very long unbroken word at the width without changing the recorded text', async () => {
    const c = canvas();
    const long = 'x'.repeat(100);
    const oneLine = c.measure('x', 200);
    const height = c.text(long, 40, 100, 200);
    assert.ok(height > oneLine * 1.5, 'wrapped onto several lines');
    assert.deepEqual(c.drawn, [long]);
    const text = (await extractPdf(await c.finish())).text;
    assert.ok(
      text.replaceAll(' ', '').includes(long),
      'every x is on the page',
    );
  });

  it('breaks an over-wide word even after leading spaces, and measure() agrees', async () => {
    const c = canvas();
    const word = 'W'.repeat(100);
    const plain = c.measure(word, 100);
    assert.ok(plain > c.measure('W', 100) * 2, 'the word wraps');
    for (const lead of [' ', '  ', '\u200B ', ' \u200B ']) {
      assert.equal(c.measure(lead + word, 100), plain, JSON.stringify(lead));
      assert.equal(c.text(lead + word, 40, 100, 100), plain);
    }
    await c.finish();
  });

  it('measure() reports the height text() then uses, for Latin and mixed text', async () => {
    const c = canvas();
    for (const value of [
      'Plain text that is long enough to wrap onto a second and third line of the box',
      'Asha அருண் 12/B, காந்தி தெரு, சென்னை — a mixed line that also wraps over lines',
    ]) {
      const measured = c.measure(value, 120, { size: 10 });
      const drawn = c.text(value, 40, 100, 120, { size: 10 });
      assert.equal(drawn, measured);
    }
    await c.finish();
  });

  it('never wraps a one-line value (amounts), and aligns it to the box edge', async () => {
    const c = canvas();
    const height = c.text('₹99,99,999.99', 40, 100, 20, { size: 12 }, true);
    assert.equal(height, c.measure('₹', 500, { size: 12 }));
    const text = (await extractPdf(await c.finish())).text;
    assert.ok(text.includes('₹99,99,999.99'));
  });

  it('draws each supported script with its own embedded font', async () => {
    const c = canvas();
    c.text('Asha Verma', 40, 100, 300);
    c.text('கிருஷ்ணமூர்த்தி', 40, 120, 300);
    c.text('सुनीता क्षत्रिय', 40, 140, 300, { bold: true });
    const bytes = (await c.finish()).toString('latin1');
    assert.match(bytes, /NotoSans-Regular/);
    assert.match(bytes, /NotoSansTamil-Regular/);
    assert.match(bytes, /NotoSansDevanagari-Bold/);
    assert.doesNotMatch(bytes, /NotoSansBengali/);
  });

  it('survives a huge string quickly (bounded work per character)', async () => {
    const c = canvas();
    const started = Date.now();
    const { sanitizeText } = await import('./documentText.js');
    sanitizeText('é中'.repeat(200_000));
    assert.ok(Date.now() - started < 5000);
    await c.finish();
  });
});
