import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { seedCatalogue } from '../../../db/catalogueSeed.js';
import {
  openDatabase,
  runMigrations,
  type Database,
} from '../../../db/client.js';
import {
  INDIC_CUSTOMERS as CUSTOMERS,
  INVOICE_FIXTURES,
  insertInvoiceFixture,
  type InvoiceFixture,
} from '../../../test/documentFixtures.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import {
  discrepancies,
  expectedInvoice,
} from '../../../test/documentVerify.js';
import { extractPdf, hasTextAnyGlyphOrder } from '../../../test/pdfText.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { renderDocument } from './documents.service.js';
import { storeDocument } from './documents.store.js';
import { INDIC_SCRIPTS } from './fonts.js';

const NOW = () => new Date('2026-11-29T00:00:00.000Z');
const BASE = INVOICE_FIXTURES.find(fixture => fixture.key === 'intra')!;

describe('customer names and addresses in Indian scripts', () => {
  let db: Database;

  before(async () => {
    db = await openDatabase(':memory:');
    await runMigrations(db);
    await seedCatalogue(db);
  });
  after(async () => db.close());

  let counter = 0;
  const insert = async (overrides: Partial<InvoiceFixture>) => {
    counter += 1;
    const fixture: InvoiceFixture = {
      ...BASE,
      key: `script-${counter}`,
      email: `script${counter}@example.com`,
      providerPaymentId: `pay_SCRIPT${String(counter).padStart(7, '0')}`,
      issuedAt: `2026-11-${String(10 + counter).padStart(2, '0')}T05:00:00.000Z`,
      paidAt: `2026-11-${String(10 + counter).padStart(2, '0')}T04:30:00.000Z`,
      timeOfSupply: `2026-11-${String(10 + counter).padStart(2, '0')}T04:30:00.000Z`,
      ...overrides,
    };
    return insertInvoiceFixture(db, fixture);
  };

  const render = (invoiceId: string) =>
    renderDocument(db, 'INVOICE', invoiceId, {
      mode: 'ISSUE',
      legalConfig: TEST_ONLY_LEGAL_CONFIG,
    });

  for (const script of INDIC_SCRIPTS) {
    it(`${script}: the name and address are drawn exactly as stored, in the ${script} font, on one page`, async () => {
      const customer = CUSTOMERS[script];
      const { invoiceId } = await insert({
        name: customer.name,
        addressLine1: customer.address,
        city: customer.city,
      });
      const rendered = await render(invoiceId);
      const bytes = rendered.bytes.toString('latin1');

      // the exact stored text was drawn
      assert.ok(rendered.texts.includes(customer.name), 'name drawn as stored');
      assert.ok(
        rendered.texts.includes(customer.address),
        'address drawn as stored',
      );
      assert.ok(
        rendered.texts.some(text => text.startsWith(customer.city)),
        'city drawn as stored',
      );
      // with this script's font, bold for the name
      assert.match(bytes, new RegExp(`NotoSans${script}-Bold`));
      assert.match(bytes, new RegExp(`NotoSans${script}-Regular`));
      assert.equal(rendered.pageCount, 1);

      // read back from the PDF itself: no substitute character, every
      // letter present, and the Latin and numeric parts verbatim
      const extracted = await extractPdf(rendered.bytes);
      assert.ok(!extracted.text.includes('?'), 'no "?" on the page');
      assert.ok(!extracted.text.includes('�'), 'no replacement character');
      assert.ok(
        hasTextAnyGlyphOrder(extracted, customer.name),
        'every word of the name is on the page',
      );
      assert.ok(
        hasTextAnyGlyphOrder(extracted, customer.address),
        'every word of the address is on the page',
      );

      // and every amount still equals the database, as with a Latin name
      assert.deepEqual(
        discrepancies(extracted, {
          ...(await expectedInvoice(db, invoiceId)),
          recipientName: '',
        }).filter(problem => !problem.startsWith('recipient name')),
        [],
      );
    });
  }

  it('mixed Latin and Indic text on one line keeps both parts', async () => {
    const { invoiceId } = await insert({
      name: 'Asha அருண் Verma',
      addressLine1: '12/B Gandhi Nagar, காந்தி தெரு',
    });
    const rendered = await render(invoiceId);
    assert.ok(rendered.texts.includes('Asha அருண் Verma'));
    const bytes = rendered.bytes.toString('latin1');
    assert.match(bytes, /NotoSans-Bold/);
    assert.match(bytes, /NotoSansTamil-Bold/);
    const extracted = await extractPdf(rendered.bytes);
    assert.ok(extracted.text.includes('Asha'));
    assert.ok(extracted.text.includes('Verma'));
    assert.ok(extracted.text.includes('12/B Gandhi Nagar,'));
  });

  it('a script with no font refuses the document and stores nothing, with a typed error that does not echo the name', async () => {
    for (const name of [
      'ಕನ್ನಡ ಹೆಸರು',
      'മലയാളം',
      'Priya 中文',
      'Asha 😀',
      'مرحبا',
    ]) {
      const { invoiceId } = await insert({ name });
      await assert.rejects(
        storeDocument(db, 'INVOICE', invoiceId, {
          legalConfig: TEST_ONLY_LEGAL_CONFIG,
          now: NOW,
        }),
        (error: unknown) => {
          assert.ok(error instanceof DocumentError);
          assert.equal(error.code, DOCUMENT_ERROR.unsupportedCharacters);
          assert.equal(error.details.field, 'recipient_name');
          assert.ok(!error.message.includes(name));
          assert.ok(!JSON.stringify(error.details).includes(name));
          return true;
        },
      );
      await assert.rejects(render(invoiceId), (error: unknown) => {
        assert.ok(error instanceof DocumentError);
        assert.equal(error.code, DOCUMENT_ERROR.unsupportedCharacters);
        return true;
      });
    }
    const stored = await db.get<{ n: number | string }>(
      'SELECT COUNT(*) AS n FROM document_files',
    );
    assert.equal(Number(stored!.n), 0);
  });
});

describe('hostile customer text cannot change or hide a financial figure', () => {
  let db: Database;

  before(async () => {
    db = await openDatabase(':memory:');
    await runMigrations(db);
    await seedCatalogue(db);
  });
  after(async () => db.close());

  const hostileNames = [
    // right-to-left override and isolates wrapped around a fake amount
    'Asha \u202E00.000,00,1₹\u202C Verma',
    'Asha \u2067₹1.00\u2069 Verma',
    // zero-width and invisible characters inside digits and identifiers
    'Asha ₹1\u200B,\u200B00\u2060,000.00 Verma',
    // a line break and label to imitate another row
    'Asha\nInvoice total ₹1.00\nTotal GST ₹0.00',
    // a very long name with no spaces
    'W'.repeat(190),
  ];

  for (const [index, name] of hostileNames.entries()) {
    it(`hostile name #${index + 1}: every amount and identifier is drawn exactly as for an ordinary name`, async () => {
      const ordinary = await insertInvoiceFixture(db, {
        ...INVOICE_FIXTURES[0]!,
        key: `ordinary-${index}`,
        email: `ordinary${index}@example.com`,
        providerPaymentId: `pay_ORD${String(index).padStart(7, '0')}`,
        issuedAt: `2026-11-${String(10 + index).padStart(2, '0')}T05:00:00.000Z`,
        paidAt: `2026-11-${String(10 + index).padStart(2, '0')}T04:30:00.000Z`,
        timeOfSupply: `2026-11-${String(10 + index).padStart(2, '0')}T04:30:00.000Z`,
      });
      const hostile = await insertInvoiceFixture(db, {
        ...INVOICE_FIXTURES[0]!,
        key: `hostile-${index}`,
        email: `hostile${index}@example.com`,
        name,
        providerPaymentId: `pay_HOS${String(index).padStart(7, '0')}`,
        issuedAt: `2026-12-${String(10 + index).padStart(2, '0')}T05:00:00.000Z`,
        paidAt: `2026-12-${String(10 + index).padStart(2, '0')}T04:30:00.000Z`,
        timeOfSupply: `2026-12-${String(10 + index).padStart(2, '0')}T04:30:00.000Z`,
      });
      const options = {
        mode: 'ISSUE' as const,
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
      };
      const a = await renderDocument(
        db,
        'INVOICE',
        ordinary.invoiceId,
        options,
      );
      const b = await renderDocument(db, 'INVOICE', hostile.invoiceId, options);

      // Money and identifiers are drawn as their own strings, and the same
      // ones as for the ordinary invoice
      const moneyStrings = (texts: string[]) =>
        texts.filter(text => /^₹[\d,]+\.\d\d$/.test(text));
      assert.deepEqual(moneyStrings(b.texts), moneyStrings(a.texts));
      assert.ok(moneyStrings(b.texts).includes('₹11,800.00'));
      assert.ok(b.texts.includes(hostile.invoiceNumber));

      // The page states the record's totals, once each
      const extracted = await extractPdf(b.bytes);
      assert.equal(
        extracted.text.split('₹11,800.00').length - 1,
        a.texts.filter(t => t === '₹11,800.00').length,
      );
      // No bidirectional or invisible character reaches the page text
      assert.doesNotMatch(
        b.texts.join(''),
        /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/,
      );
      // The hostile text is on the page as ordinary, inert text in the
      // recipient block, never as a table row of its own
      assert.equal(b.pageCount, a.pageCount);
    });
  }
});
