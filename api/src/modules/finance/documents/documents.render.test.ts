import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { Database } from '../../../db/client.js';
import type { InsertedFixtures } from '../../../test/documentFixtures.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';
import {
  fixtureDocuments,
  openFixtureDatabase,
  renderFixtures,
} from '../../../test/documentRender.js';
import {
  extractPdf,
  hasText,
  hasTextAnyGlyphOrder,
} from '../../../test/pdfText.js';
import { amountInWords } from './amountInWords.js';
import { formatIstDate, formatIstDateTime } from './dates.js';
import {
  LEGAL_FIELD_KEYS,
  PRODUCTION_LEGAL_CONFIG,
  type LegalConfig,
} from './document.legal.js';
import { formatBasisPoints, formatRupees } from './money.js';
import { renderDocument } from './documents.service.js';
import type { RenderedDocument } from './renderTypes.js';
import { SUPPLIER_CONFIG } from '../gst/gst.config.js';

const money = (value: unknown) => formatRupees(BigInt(String(value)));

// What a stored invoice says, read straight from the database rows (not
// through the document model), formatted by the one money formatter
const invoiceExpectations = async (db: Database, invoiceId: string) => {
  const inv = (await db.get<Record<string, any>>(
    'SELECT * FROM invoices WHERE id = $1',
    [invoiceId],
  ))!;
  const pay = (await db.get<Record<string, any>>(
    'SELECT * FROM payments WHERE id = $1',
    [inv.payment_id],
  ))!;
  const snap = (await db.get<Record<string, any>>(
    'SELECT * FROM payment_tax_snapshots WHERE invoice_id = $1',
    [invoiceId],
  ))!;
  const strings = [
    inv.invoice_number,
    formatIstDate(inv.issued_at.toISOString()),
    formatIstDateTime(inv.time_of_supply.toISOString()),
    inv.fiscal_year,
    snap.supplier_legal_name,
    `GSTIN: ${snap.supplier_gstin}`,
    `State: ${SUPPLIER_CONFIG.state} (${snap.supplier_state_code})`,
    snap.supplier_address,
    snap.recipient_address_line1,
    `${snap.recipient_city}, ${snap.recipient_state} - ${snap.recipient_pin_code}`,
    `State: ${snap.recipient_state} (${snap.recipient_state_code})`,
    `Email: ${snap.recipient_email}`,
    `Mobile: ${snap.recipient_mobile}`,
    `Place of supply ${snap.recipient_state} (${snap.place_of_supply_state_code})`,
    snap.sac_code,
    pay.item_description,
    String(pay.quantity),
    money(pay.unit_price_paise),
    money(snap.taxable_amount_paise),
    money(snap.total_gst_paise),
    money(snap.total_amount_paise),
    amountInWords(BigInt(String(snap.total_amount_paise))),
    pay.provider_payment_id,
  ];
  if (snap.supply_type === 'INTER_STATE') {
    strings.push(
      'Inter-state supply',
      `IGST ${formatBasisPoints(snap.igst_rate_basis_points)} ${money(snap.taxable_amount_paise)} ${money(snap.igst_paise)}`,
    );
  } else {
    strings.push(
      'Intra-state supply',
      `CGST ${formatBasisPoints(snap.cgst_rate_basis_points)} ${money(snap.taxable_amount_paise)} ${money(snap.cgst_paise)}`,
      `SGST ${formatBasisPoints(snap.sgst_rate_basis_points)} ${money(snap.taxable_amount_paise)} ${money(snap.sgst_paise)}`,
    );
  }
  if (snap.recipient_customer_type === 'BUSINESS') {
    strings.push(
      snap.recipient_business_name,
      `GSTIN: ${snap.recipient_gstin}`,
      `Contact: ${snap.recipient_name}`,
    );
    if (pay.purchase_order_reference)
      strings.push(`PO reference: ${pay.purchase_order_reference}`);
  } else {
    strings.push(snap.recipient_name);
  }
  return strings;
};

const creditNoteExpectations = async (db: Database, creditNoteId: string) => {
  const cn = (await db.get<Record<string, any>>(
    'SELECT * FROM credit_notes WHERE id = $1',
    [creditNoteId],
  ))!;
  const inv = (await db.get<Record<string, any>>(
    'SELECT * FROM invoices WHERE id = $1',
    [cn.invoice_id],
  ))!;
  const refund = (await db.get<Record<string, any>>(
    'SELECT * FROM payment_refunds WHERE id = $1',
    [cn.refund_id],
  ))!;
  const snap = (await db.get<Record<string, any>>(
    'SELECT * FROM payment_tax_snapshots WHERE invoice_id = $1',
    [cn.invoice_id],
  ))!;
  const upTo = (await db.get<Record<string, any>>(
    `SELECT COALESCE(SUM(c.total_amount_paise), 0) AS total FROM credit_notes c
     WHERE c.invoice_id = $1 AND c.sequence_number <= $2 AND c.fiscal_year = $3`,
    [cn.invoice_id, cn.sequence_number, cn.fiscal_year],
  ))!;
  const remaining =
    BigInt(String(snap.total_amount_paise)) - BigInt(String(upTo.total));
  const strings = [
    cn.credit_note_number,
    formatIstDate(cn.issued_at.toISOString()),
    cn.fiscal_year,
    inv.invoice_number,
    formatIstDate(inv.issued_at.toISOString()),
    refund.provider_refund_id,
    refund.receipt,
    formatIstDate(refund.processed_at.toISOString()),
    money(cn.taxable_amount_paise),
    money(cn.total_gst_paise),
    money(cn.total_amount_paise),
    amountInWords(BigInt(String(cn.total_amount_paise))),
    `Original invoice total ${money(snap.total_amount_paise)}`,
    `Credited by this note ${money(cn.total_amount_paise)}`,
    `Credited to date ${money(upTo.total)}`,
    `Remaining invoice balance ${formatRupees(remaining)}`,
    TEST_ONLY_LEGAL_CONFIG.creditNoteReasonLabel.value!,
    snap.supplier_legal_name,
    snap.recipient_name,
    `Place of supply ${snap.recipient_state} (${snap.place_of_supply_state_code})`,
  ];
  if (snap.supply_type === 'INTER_STATE') {
    strings.push(
      `IGST ${formatBasisPoints(cn.igst_rate_basis_points)} ${money(cn.igst_paise)}`,
    );
  } else {
    strings.push(
      `CGST ${formatBasisPoints(cn.cgst_rate_basis_points)} ${money(cn.cgst_paise)}`,
      `SGST ${formatBasisPoints(cn.sgst_rate_basis_points)} ${money(cn.sgst_paise)}`,
    );
  }
  return strings;
};

describe('document content equals the database', () => {
  let db: Database;
  let fx: InsertedFixtures;
  let issued: Record<string, RenderedDocument>;
  let specimen: Record<string, RenderedDocument>;

  before(async () => {
    ({ db, fx } = await openFixtureDatabase());
    issued = await renderFixtures(db, fx, 'ISSUE', TEST_ONLY_LEGAL_CONFIG);
    specimen = await renderFixtures(
      db,
      fx,
      'SPECIMEN',
      PRODUCTION_LEGAL_CONFIG,
    );
  });
  after(async () => {
    await db.close();
  });

  it('every invoice shows every amount, number, date, name, GSTIN, state, SAC, rate, reference and the amount in words', async () => {
    for (const [name, invoice] of Object.entries(fx.invoices)) {
      const extracted = await extractPdf(issued[`invoice:${name}`].bytes);
      for (const expected of await invoiceExpectations(db, invoice.invoiceId)) {
        assert.ok(
          hasTextAnyGlyphOrder(extracted, expected),
          `invoice ${name} shows "${expected}"`,
        );
      }
      assert.ok(hasText(extracted, '₹'), 'rupee sign extracted');
    }
  });

  it('every credit note shows its own amounts, the invoice and refund references, cumulative and remaining', async () => {
    for (const [name, note] of Object.entries(fx.creditNotes)) {
      const extracted = await extractPdf(issued[`creditnote:${name}`].bytes);
      for (const expected of await creditNoteExpectations(
        db,
        note.creditNoteId,
      )) {
        assert.ok(
          hasText(extracted, expected),
          `credit note ${name} shows "${expected}"`,
        );
      }
    }
  });

  it('the final credit note leaves nothing of the invoice outstanding; the partial leaves the rest', async () => {
    const final = await extractPdf(issued['creditnote:intra-final'].bytes);
    assert.ok(hasText(final, 'Remaining invoice balance ₹0.00'));
    assert.ok(hasText(final, 'Credited to date ₹11,800.00'));
    const partial = await extractPdf(issued['creditnote:intra-partial'].bytes);
    assert.ok(hasText(partial, 'Remaining invoice balance ₹8,850.00'));
    assert.ok(hasText(partial, 'Total credited ₹2,950.00'));
  });

  it('ISSUE mode output carries no placeholder marker and no specimen banner', async () => {
    for (const [key, doc] of Object.entries(issued)) {
      const extracted = await extractPdf(doc.bytes);
      assert.ok(!extracted.text.includes('[PENDING'), `${key} has no marker`);
      assert.ok(!extracted.text.includes('SPECIMEN'), `${key} has no banner`);
      assert.ok(doc.texts.every(t => !t.includes('[PENDING')));
      assert.ok(hasText(extracted, TEST_ONLY_LEGAL_CONFIG.supplierCin.value!));
    }
  });

  it('the footer wording carries the document number', async () => {
    const inv = await extractPdf(issued['invoice:intra'].bytes);
    assert.ok(hasText(inv, `issued record ${fx.invoices.intra.invoiceNumber}`));
    const cn = await extractPdf(issued['creditnote:intra-partial'].bytes);
    assert.ok(
      hasText(
        cn,
        `issued record ${fx.creditNotes['intra-partial'].creditNoteNumber}`,
      ),
    );
  });

  it('SPECIMEN output marks every unresolved field and carries a banner on every page', async () => {
    const invoiceFields = LEGAL_FIELD_KEYS.filter(
      k => !['creditNoteTitle', 'creditNoteReasonLabel'].includes(k),
    );
    const creditFields = LEGAL_FIELD_KEYS.filter(
      k => !['invoiceTitle', 'reverseChargeStatement'].includes(k),
    );
    for (const doc of fixtureDocuments(fx)) {
      const rendered = specimen[doc.key];
      const extracted = await extractPdf(rendered.bytes);
      const fields = doc.kind === 'INVOICE' ? invoiceFields : creditFields;
      for (const field of fields) {
        assert.ok(
          extracted.text.includes(`[PENDING: ${field}]`),
          `${doc.key} marks ${field}`,
        );
      }
      const banner =
        doc.kind === 'INVOICE'
          ? 'SPECIMEN, NOT A TAX INVOICE'
          : 'SPECIMEN, NOT A CREDIT NOTE';
      assert.equal(extracted.pages.length, rendered.pageCount);
      for (const page of extracted.pages)
        assert.ok(page.includes(banner), `${doc.key} banner on every page`);
    }
  });

  it('is A4, embeds Noto Sans, uses no standard font, and draws the rupee sign', async () => {
    for (const doc of fixtureDocuments(fx)) {
      const bytes = issued[doc.key].bytes;
      const extracted = await extractPdf(bytes);
      for (const [w, h] of extracted.pageSizes) {
        assert.ok(
          Math.abs(w - 595.28) < 0.05 && Math.abs(h - 841.89) < 0.05,
          `${doc.key} is A4`,
        );
      }
      const raw = bytes.toString('latin1');
      assert.match(raw, /\/FontName \/[A-Z]{6}\+NotoSans-Regular/);
      assert.match(raw, /\/FontName \/[A-Z]{6}\+NotoSans-Bold/);
      assert.ok(!raw.includes('/Helvetica'), 'no unembedded standard font');
      assert.ok(raw.includes('/FontFile2'), 'font program embedded');
      assert.ok(extracted.text.includes('₹'));
    }
  });

  it('metadata comes from the document: dates are the issue time, nothing random', async () => {
    const extracted = await extractPdf(issued['invoice:intra'].bytes);
    assert.equal(
      extracted.info.Title,
      `Tax Invoice (invented) ${fx.invoices.intra.invoiceNumber}`,
    );
    assert.equal(extracted.info.Author, SUPPLIER_CONFIG.legalName);
    assert.equal(extracted.info.CreationDate, 'D:20261120050000Z');
    assert.equal(extracted.info.ModDate, 'D:20261120050000Z');
    const odd = await extractPdf(issued['invoice:odd'].bytes);
    assert.equal(odd.info.CreationDate, 'D:20270331183500Z');
  });
});

describe('determinism', () => {
  it('two renders of the same record are byte-identical, even seconds apart and across databases', async () => {
    const a = await openFixtureDatabase();
    const b = await openFixtureDatabase();
    try {
      const first = await renderFixtures(
        a.db,
        a.fx,
        'ISSUE',
        TEST_ONLY_LEGAL_CONFIG,
      );
      await new Promise(resolve => setTimeout(resolve, 1100));
      const second = await renderFixtures(
        a.db,
        a.fx,
        'ISSUE',
        TEST_ONLY_LEGAL_CONFIG,
      );
      const other = await renderFixtures(
        b.db,
        b.fx,
        'ISSUE',
        TEST_ONLY_LEGAL_CONFIG,
      );
      for (const key of Object.keys(first)) {
        assert.ok(
          first[key].bytes.equals(second[key].bytes),
          `${key} same database, later`,
        );
        assert.ok(
          first[key].bytes.equals(other[key].bytes),
          `${key} other database`,
        );
      }
    } finally {
      await a.db.close();
      await b.db.close();
    }
  });
});

describe('long and unusual content', () => {
  let db: Database;
  let fx: InsertedFixtures;
  before(async () => {
    ({ db, fx } = await openFixtureDatabase());
  });
  after(async () => {
    await db.close();
  });

  const withTerms = (terms: string): LegalConfig => ({
    ...TEST_ONLY_LEGAL_CONFIG,
    termsText: { value: terms, proposed: null },
  });

  it('flows onto further pages, with a continuation heading, page numbers, the banner and every amount once', async () => {
    const terms = Array.from(
      { length: 90 },
      (_, i) =>
        `Clause ${i + 1}: this is a long invented term that must wrap across the page width and run onto further pages.`,
    ).join(' ');
    const rendered = await renderDocument(
      db,
      'INVOICE',
      fx.invoices.inter.invoiceId,
      {
        mode: 'SPECIMEN',
        legalConfig: withTerms(terms),
      },
    );
    assert.ok(rendered.pageCount >= 2, `pages: ${rendered.pageCount}`);
    const extracted = await extractPdf(rendered.bytes);
    assert.equal(extracted.pages.length, rendered.pageCount);
    assert.ok(extracted.pages[1].includes('(continued)'));
    for (const [i, page] of extracted.pages.entries()) {
      assert.ok(page.includes(`Page ${i + 1} of ${rendered.pageCount}`));
      assert.ok(page.includes('SPECIMEN, NOT A TAX INVOICE'));
    }
    assert.ok(hasText(extracted, 'Clause 90:'));
    assert.equal(
      extracted.text.split('₹29,500.00').length - 1,
      1,
      'the invoice total is stated once',
    );
  });

  it('wraps a long description and a long unbroken name without dropping text or amounts', async () => {
    await db.exec(`SET session_replication_role = replica`);
    const longWords = Array.from({ length: 100 }, (_, i) => `module${i}`).join(
      ' ',
    );
    await db.query(`UPDATE payments SET item_description = $1 WHERE id = $2`, [
      longWords,
      fx.invoices.odd.paymentId,
    ]);
    await db.query(
      `UPDATE payment_tax_snapshots SET recipient_name = $1 WHERE invoice_id = $2`,
      ['W'.repeat(190), fx.invoices.odd.invoiceId],
    );
    await db.exec(`SET session_replication_role = DEFAULT`);
    const rendered = await renderDocument(
      db,
      'INVOICE',
      fx.invoices.odd.invoiceId,
      {
        mode: 'ISSUE',
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
      },
    );
    const extracted = await extractPdf(rendered.bytes);
    assert.ok(hasText(extracted, longWords));
    // the unbroken name wraps at invisible break marks, so lines are joined
    assert.ok(extracted.text.replaceAll(' ', '').includes('W'.repeat(190)));
    assert.ok(hasText(extracted, '₹1,179.99'));
    assert.ok(
      hasText(
        extracted,
        'Rupees One Thousand One Hundred Seventy Nine and Paise Ninety Nine Only',
      ),
    );
  });

  it('a missing item description is stated as not recorded, not invented', async () => {
    await db.exec(`SET session_replication_role = replica`);
    await db.query(
      `UPDATE payments SET item_description = NULL WHERE id = $1`,
      [fx.invoices.intra.paymentId],
    );
    await db.exec(`SET session_replication_role = DEFAULT`);
    const rendered = await renderDocument(
      db,
      'INVOICE',
      fx.invoices.intra.invoiceId,
      {
        mode: 'ISSUE',
        legalConfig: TEST_ONLY_LEGAL_CONFIG,
      },
    );
    assert.ok(hasText(await extractPdf(rendered.bytes), '(not recorded)'));
  });
});

describe('the signature block is never left alone on a page', () => {
  let db: Database;
  let fx: InsertedFixtures;

  before(async () => {
    ({ db, fx } = await openFixtureDatabase());
  });
  after(async () => {
    await db.close();
  });

  // What a page holds besides the banner, the running heading, the
  // signature wording and the footer
  const bodyOf = (page: string, config: LegalConfig): string => {
    let body = page;
    for (const text of [
      'SPECIMEN, NOT A CREDIT NOTE',
      'SPECIMEN, NOT A TAX INVOICE',
      config.authorisedSignatory.value ?? '[PENDING: authorisedSignatory]',
      '[PENDING: systemGeneratedFooter]',
    ]) {
      body = body.replaceAll(text, ' ');
    }
    return body
      .replace(/SriDha Academy: (credit note|invoice) \S+ \(continued\)/g, ' ')
      .replace(/SriDha Academy \| \S+ \| \d+ \w+ \d{4}/g, ' ')
      .replace(/Page \d+ of \d+/g, ' ')
      .replace(/System generated [^;]*; issued record \S+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  it('every specimen and issue-mode fixture: any later page carries real content with the signature', async () => {
    for (const doc of fixtureDocuments(fx)) {
      for (const [mode, config] of [
        ['SPECIMEN', PRODUCTION_LEGAL_CONFIG],
        ['ISSUE', TEST_ONLY_LEGAL_CONFIG],
      ] as const) {
        const rendered = await renderDocument(db, doc.kind, doc.id, {
          mode,
          legalConfig: config,
        });
        if (rendered.pageCount === 1) continue;
        const extracted = await extractPdf(rendered.bytes);
        const last = bodyOf(extracted.pages.at(-1)!, config);
        assert.ok(
          last.length > 0,
          `${doc.key} (${mode}): the last page holds nothing but the signature"`,
        );
      }
    }
  });

  it('with terms of every length, the signature always shares its page with the text before it', async () => {
    const ids = [
      ['INVOICE', fx.invoices.inter!.invoiceId],
      ['CREDIT_NOTE', fx.creditNotes['inter-partial']!.creditNoteId],
    ] as const;
    let multiPage = 0;
    for (const [kind, id] of ids) {
      for (let clauses = 1; clauses <= 48; clauses += 1) {
        const terms = Array.from(
          { length: clauses },
          (_, i) => `Clause ${i + 1}: an invented term that wraps over lines.`,
        ).join(' ');
        const config: LegalConfig = {
          ...TEST_ONLY_LEGAL_CONFIG,
          termsText: { value: terms, proposed: null },
        };
        const rendered = await renderDocument(db, kind, id, {
          mode: 'ISSUE',
          legalConfig: config,
        });
        if (rendered.pageCount === 1) continue;
        multiPage += 1;
        const extracted = await extractPdf(rendered.bytes);
        const last = bodyOf(extracted.pages.at(-1)!, config);
        assert.ok(
          last.length > 0,
          `${kind} with ${clauses} clauses: the last page holds nothing but the signature"`,
        );
      }
    }
    assert.ok(multiPage > 10, 'the sweep reached multi-page documents');
  });

  it('terms that run over three pages: the signature still shares the last page with the text (every length around the page boundary)', async () => {
    const id = fx.creditNotes['asym-partial']!.creditNoteId;
    let threePages = 0;
    for (const sac of [10, 63, 100]) {
      for (let clauses = 118; clauses <= 130; clauses += 1) {
        const terms = Array.from(
          { length: clauses },
          (_, i) => `Clause ${i + 1}: an invented term that wraps over lines.`,
        ).join(' ');
        const config: LegalConfig = {
          ...TEST_ONLY_LEGAL_CONFIG,
          sacDescription: { value: 'd'.repeat(sac), proposed: null },
          termsText: { value: terms, proposed: null },
        };
        const rendered = await renderDocument(db, 'CREDIT_NOTE', id, {
          mode: 'ISSUE',
          legalConfig: config,
        });
        if (rendered.pageCount >= 3) threePages += 1;
        const extracted = await extractPdf(rendered.bytes);
        const last = bodyOf(extracted.pages.at(-1)!, config);
        assert.ok(
          last.length > 0,
          `sac ${sac}, ${clauses} clauses: last page holds nothing but the signature`,
        );
      }
    }
    assert.ok(threePages > 10, 'the sweep reached three-page documents');
  });
});
