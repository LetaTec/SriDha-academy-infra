import { randomUUID } from 'node:crypto';

import type { DatabaseClient } from '../db/client.js';
import { transaction, type Database } from '../db/client.js';
import {
  INDIC_SCRIPTS,
  type IndicScript,
} from '../modules/finance/documents/fonts.js';
import { SUPPLIER_CONFIG } from '../modules/finance/gst/gst.config.js';
import {
  allocateInvoiceNumber,
  insertInvoice,
} from '../modules/finance/invoices/invoices.repository.js';
import { allocateCreditNoteNumber } from '../modules/finance/invoices/creditNotes.repository.js';
import { insertTaxSnapshot } from '../modules/finance/invoices/taxSnapshots.repository.js';

// Deterministic financial records for document tests: every identifier,
// timestamp, name and amount is fixed, so a PDF rendered from them is the
// same bytes on every run (the byte-level golden test depends on that).
// Rows are written with the repositories the issuing code uses, and the
// database guards (sequence, snapshot, refund, credit limits) all apply.
// Nothing here is a real customer.

// Invented customers who write their name and address in their own script
// (each becomes a fixture invoice below, so the golden hashes cover shaping)
export const INDIC_CUSTOMERS: Record<
  IndicScript,
  { name: string; address: string; city: string }
> = {
  Devanagari: {
    name: 'सुनीता क्षत्रिय',
    address: '12 गांधी मार्ग, श्री निवास',
    city: 'जयपुर',
  },
  Tamil: {
    name: 'கிருஷ்ணமூர்த்தி',
    address: '7 காந்தி தெரு, ஸ்ரீ நகர்',
    city: 'சென்னை',
  },
  Bengali: {
    name: 'রবীন্দ্রনাথ ঠাকুর',
    address: '১২ পার্ক স্ট্রিট, ক্ষেত্র',
    city: 'কলকাতা',
  },
  Gujarati: {
    name: 'પટેલ ક્ષત્રિય',
    address: '૧૨ ગાંધી રોડ, શ્રી નગર',
    city: 'અમદાવાદ',
  },
  Telugu: {
    name: 'శ్రీనివాస్ రెడ్డి',
    address: '12 గాంధీ రోడ్, క్షేత్ర',
    city: 'హైదరాబాద్',
  },
  Gurmukhi: {
    name: 'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ',
    address: '12 ਮਾਲ ਰੋਡ, ਸ੍ਰੀ ਨਗਰ',
    city: 'ਅੰਮ੍ਰਿਤਸਰ',
  },
};

export type InvoiceFixture = {
  key: string;
  customerType: 'INDIVIDUAL' | 'BUSINESS';
  name: string;
  email: string;
  mobile: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  stateCode: string;
  pinCode: string;
  business: { name: string; gstin: string; po: string | null } | null;
  itemDescription: string | null;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  paidAt: string;
  issuedAt: string;
  timeOfSupply: string;
  providerPaymentId: string;
};

export type CreditNoteFixture = {
  key: string;
  invoiceKey: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  issuedAt: string;
  refundProcessedAt: string;
  providerRefundId: string;
  receipt: string;
};

const total = (f: {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}) => f.taxablePaise + f.cgstPaise + f.sgstPaise + f.igstPaise;

export const fixtureTotal = total;

export const INVOICE_FIXTURES: InvoiceFixture[] = [
  {
    // Intra-state (buyer in the supplier's state): CGST + SGST
    key: 'intra',
    customerType: 'INDIVIDUAL',
    name: 'Asha Verma',
    email: 'asha.verma@example.com',
    mobile: '+91 98290 11122',
    addressLine1: '12 Bapu Bazaar',
    addressLine2: 'Near Clock Tower',
    city: 'Jaipur',
    state: 'Rajasthan',
    stateCode: '08',
    pinCode: '302003',
    business: null,
    itemDescription: 'Learn GST for Class 11',
    taxablePaise: 1_000_000,
    cgstPaise: 90_000,
    sgstPaise: 90_000,
    igstPaise: 0,
    paidAt: '2026-11-20T04:30:00.000Z',
    issuedAt: '2026-11-20T05:00:00.000Z',
    timeOfSupply: '2026-11-20T04:30:00.000Z',
    providerPaymentId: 'pay_FIXTURE0000001',
  },
  {
    // Inter-state business customer with a GSTIN and a PO reference: IGST
    key: 'inter',
    customerType: 'BUSINESS',
    name: 'Rohan Kulkarni',
    email: 'accounts@kulkarni-traders.example.com',
    mobile: '+91 98200 33344',
    addressLine1: 'Unit 4, Lower Parel Industrial Estate',
    addressLine2: null,
    city: 'Mumbai',
    state: 'Maharashtra',
    stateCode: '27',
    pinCode: '400013',
    business: {
      name: 'Kulkarni Traders Private Limited',
      gstin: '27AAAAA0000A1Z5',
      po: 'PO-2026-0457',
    },
    itemDescription:
      'Accounts and GST Practical Workshop for Commerce Teachers (online, 10 live sessions)',
    taxablePaise: 2_500_000,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 450_000,
    paidAt: '2026-11-21T08:15:00.000Z',
    issuedAt: '2026-11-21T08:45:00.000Z',
    timeOfSupply: '2026-11-21T08:15:00.000Z',
    providerPaymentId: 'pay_FIXTURE0000002',
  },
  {
    // Odd paise, paid on 31 March (IST) and issued after midnight IST on
    // 1 April, so its financial year differs from its time of supply's
    key: 'odd',
    customerType: 'INDIVIDUAL',
    name: 'Meera Iyer',
    email: 'meera.iyer@example.com',
    mobile: '+91 98450 55566',
    addressLine1: '7 Residency Road',
    addressLine2: null,
    city: 'Bengaluru',
    state: 'Karnataka',
    stateCode: '29',
    pinCode: '560025',
    business: null,
    itemDescription: 'Ray Optics, Class 12',
    taxablePaise: 99_999,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 18_000,
    paidAt: '2027-03-31T10:00:00.000Z',
    issuedAt: '2027-03-31T18:35:00.000Z',
    timeOfSupply: '2027-03-31T10:00:00.000Z',
    providerPaymentId: 'pay_FIXTURE0000003',
  },
  {
    // Unequal CGST and SGST (CGST is one rupee and one paisa more), so a
    // page that swapped or merged the two columns cannot match the record
    key: 'asym',
    customerType: 'INDIVIDUAL',
    name: 'Kavita Rao',
    email: 'kavita.rao@example.com',
    mobile: '+91 98860 77788',
    addressLine1: '21 Lakeview Road',
    addressLine2: null,
    city: 'Jaipur',
    state: 'Rajasthan',
    stateCode: '08',
    pinCode: '302001',
    business: null,
    itemDescription: 'Organic Chemistry, Class 12',
    taxablePaise: 1_000_000,
    cgstPaise: 90_101,
    sgstPaise: 90_000,
    igstPaise: 0,
    paidAt: '2026-11-22T04:30:00.000Z',
    issuedAt: '2026-11-22T05:00:00.000Z',
    timeOfSupply: '2026-11-22T04:30:00.000Z',
    providerPaymentId: 'pay_FIXTURE0000004',
  },
  ...INDIC_SCRIPTS.map((script, index): InvoiceFixture => {
    const customer = INDIC_CUSTOMERS[script];
    return {
      key: `indic-${script.toLowerCase()}`,
      customerType: 'INDIVIDUAL',
      name: customer.name,
      email: `${script.toLowerCase()}.customer@example.com`,
      mobile: `+91 98000 0${index}000`,
      addressLine1: customer.address,
      addressLine2: null,
      city: customer.city,
      state: 'Rajasthan',
      stateCode: '08',
      pinCode: '302004',
      business: null,
      itemDescription: 'Learn GST for Class 11',
      taxablePaise: 1_000_000,
      cgstPaise: 90_000,
      sgstPaise: 90_000,
      igstPaise: 0,
      paidAt: `2026-11-${String(23 + index).padStart(2, '0')}T04:30:00.000Z`,
      issuedAt: `2026-11-${String(23 + index).padStart(2, '0')}T05:00:00.000Z`,
      timeOfSupply: `2026-11-${String(23 + index).padStart(2, '0')}T04:30:00.000Z`,
      providerPaymentId: `pay_FIXTURE00001${index}`,
    };
  }),
];

export const CREDIT_NOTE_FIXTURES: CreditNoteFixture[] = [
  {
    // A quarter of the intra-state invoice (partial)
    key: 'intra-partial',
    invoiceKey: 'intra',
    taxablePaise: 250_000,
    cgstPaise: 22_500,
    sgstPaise: 22_500,
    igstPaise: 0,
    issuedAt: '2026-11-25T06:00:00.000Z',
    refundProcessedAt: '2026-11-25T05:30:00.000Z',
    providerRefundId: 'rfnd_FIXTURE00000001',
    receipt: 'rcpt_FIXTURE00000001',
  },
  {
    // The remainder of the intra-state invoice (final)
    key: 'intra-final',
    invoiceKey: 'intra',
    taxablePaise: 750_000,
    cgstPaise: 67_500,
    sgstPaise: 67_500,
    igstPaise: 0,
    issuedAt: '2026-11-27T06:00:00.000Z',
    refundProcessedAt: '2026-11-27T05:30:00.000Z',
    providerRefundId: 'rfnd_FIXTURE00000002',
    receipt: 'rcpt_FIXTURE00000002',
  },
  {
    // A third of the inter-state invoice (IGST only, odd paise)
    key: 'inter-partial',
    invoiceKey: 'inter',
    taxablePaise: 847_458,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 152_542,
    issuedAt: '2026-11-26T09:00:00.000Z',
    refundProcessedAt: '2026-11-26T08:40:00.000Z',
    providerRefundId: 'rfnd_FIXTURE00000003',
    receipt: 'rcpt_FIXTURE00000003',
  },
  {
    // Part of the asymmetric invoice, again with CGST above SGST
    key: 'asym-partial',
    invoiceKey: 'asym',
    taxablePaise: 400_000,
    cgstPaise: 36_050,
    sgstPaise: 36_000,
    igstPaise: 0,
    issuedAt: '2026-11-28T06:00:00.000Z',
    refundProcessedAt: '2026-11-28T05:30:00.000Z',
    providerRefundId: 'rfnd_FIXTURE00000004',
    receipt: 'rcpt_FIXTURE00000004',
  },
];

const stamp = (iso: string) => new Date(iso).toISOString();

export type InsertedInvoice = {
  invoiceId: string;
  paymentId: string;
  invoiceNumber: string;
};

export type InsertedCreditNote = {
  creditNoteId: string;
  refundId: string;
  creditNoteNumber: string;
};

const ID = (kind: string, key: string) => `fx-${kind}-${key}`;

export const insertInvoiceFixture = async (
  db: Database,
  fixture: InvoiceFixture,
): Promise<InsertedInvoice> => {
  const { key } = fixture;
  const userId = ID('user', key);
  const paymentId = ID('payment', key);
  const quoteId = ID('quote', key);
  const invoiceId = ID('invoice', key);
  const totalPaise = total(fixture);
  const gstPaise = fixture.cgstPaise + fixture.sgstPaise + fixture.igstPaise;
  const intra = fixture.igstPaise === 0;
  const rateBp = 1800;
  const half = rateBp / 2;
  const created = stamp(fixture.paidAt);
  const issuedAt = new Date(fixture.issuedAt);

  await transaction(db, async tx => {
    await tx.query(
      `INSERT INTO users (id, email, role, created_at, updated_at)
       VALUES ($1, $2, 'STUDENT', $3, $3)`,
      [userId, fixture.email, created],
    );
    await tx.query(
      `INSERT INTO pre_registrations (id, user_id, topic_id, status, created_at, updated_at)
       VALUES ($1, $2, 'topic_accounts_gst_class_11', 'CONFIRMED', $3, $3)`,
      [ID('pre', key), userId, created],
    );
    await tx.query(
      `INSERT INTO tax_quotes (
         id, quote_key, customer_email, item_type, item_id, customer_type,
         taxable_amount_paise, gst_rate_basis_points, cgst_paise, sgst_paise,
         igst_paise, total_gst_paise, total_amount_paise, supplier_state_code,
         place_of_supply_state_code, supply_type, sac_code, calculation_version,
         rounding_policy, status, expires_at, created_at)
       VALUES ($1, $2, $3, 'TOPIC', 'topic_accounts_gst_class_11', $4,
         $5, $6, $7, $8, $9, $10, $11, '08', $12, $13, '999293', 'v1',
         'HALF_UP_COMPONENT_SUM', 'CONSUMED', $14, $15)`,
      [
        quoteId,
        `fx-${key}`,
        fixture.email,
        fixture.customerType,
        fixture.taxablePaise,
        rateBp,
        fixture.cgstPaise,
        fixture.sgstPaise,
        fixture.igstPaise,
        gstPaise,
        totalPaise,
        fixture.stateCode,
        intra ? 'INTRA_STATE' : 'INTER_STATE',
        stamp('2027-12-31T00:00:00Z'),
        created,
      ],
    );
    await tx.query(
      `INSERT INTO payments (
         id, user_id, pre_registration_id, amount_paise, currency, provider,
         provider_order_id, provider_payment_id, status, billing_name,
         billing_email, billing_mobile, billing_state, billing_city,
         customer_type, address_line1, address_line2, pin_code,
         billing_state_code, business_legal_name, gstin, gstin_state_code,
         gstin_check, purchase_order_reference, item_description,
         item_topic_id, unit_price_paise, quantity, paid_at, created_at,
         updated_at)
       VALUES ($1, $2, $3, $4, 'INR', 'RAZORPAY', $5, $6, 'PAID', $7, $8, $9,
         $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22,
         'topic_accounts_gst_class_11', $23, 1, $24, $24, $24)`,
      [
        paymentId,
        userId,
        ID('pre', key),
        totalPaise,
        `order_FIXTURE_${key}`,
        fixture.providerPaymentId,
        fixture.name,
        fixture.email,
        fixture.mobile,
        fixture.state,
        fixture.city,
        fixture.customerType,
        fixture.addressLine1,
        fixture.addressLine2,
        fixture.pinCode,
        fixture.stateCode,
        fixture.business?.name ?? null,
        fixture.business?.gstin ?? null,
        fixture.business ? fixture.business.gstin.slice(0, 2) : null,
        fixture.business ? 'FORMAT_VALID' : null,
        fixture.business?.po ?? null,
        fixture.itemDescription,
        fixture.taxablePaise,
        stamp(fixture.paidAt),
      ],
    );
    await tx.query(
      `UPDATE payments SET tax_status = 'QUOTED', tax_quote_id = $2 WHERE id = $1`,
      [paymentId, quoteId],
    );

    const number = await allocateInvoiceNumber(tx, issuedAt);
    await insertInvoice(tx, {
      id: invoiceId,
      invoiceNumber: number.invoiceNumber,
      paymentId,
      fiscalYear: number.fiscalYear,
      sequenceNumber: number.sequenceNumber,
      timeOfSupply: stamp(fixture.timeOfSupply),
      issuedAt: stamp(fixture.issuedAt),
      status: 'ISSUED',
      timestamp: stamp(fixture.issuedAt),
    });
    await insertTaxSnapshot(tx, {
      id: ID('snapshot', key),
      paymentId,
      invoiceId,
      quoteId,
      supplierLegalName: SUPPLIER_CONFIG.legalName,
      supplierGstin: SUPPLIER_CONFIG.gstin,
      supplierStateCode: SUPPLIER_CONFIG.stateCode,
      supplierAddress: SUPPLIER_CONFIG.registeredAddress,
      recipientName: fixture.name,
      recipientEmail: fixture.email,
      recipientMobile: fixture.mobile,
      recipientCustomerType: fixture.customerType,
      recipientAddressLine1: fixture.addressLine1,
      recipientAddressLine2: fixture.addressLine2,
      recipientCity: fixture.city,
      recipientState: fixture.state,
      recipientStateCode: fixture.stateCode,
      recipientPinCode: fixture.pinCode,
      recipientBusinessName: fixture.business?.name ?? null,
      recipientGstin: fixture.business?.gstin ?? null,
      recipientGstinStateCode: fixture.business
        ? fixture.business.gstin.slice(0, 2)
        : null,
      placeOfSupplyStateCode: fixture.stateCode,
      supplyType: intra ? 'INTRA_STATE' : 'INTER_STATE',
      sacCode: '999293',
      pricingMode: 'EXCLUSIVE',
      taxableAmountPaise: fixture.taxablePaise,
      gstRateBasisPoints: rateBp,
      cgstRateBasisPoints: intra ? half : 0,
      cgstPaise: fixture.cgstPaise,
      sgstRateBasisPoints: intra ? half : 0,
      sgstPaise: fixture.sgstPaise,
      igstRateBasisPoints: intra ? 0 : rateBp,
      igstPaise: fixture.igstPaise,
      totalGstPaise: gstPaise,
      totalAmountPaise: totalPaise,
      calculationVersion: 'v1',
      roundingPolicy: 'HALF_UP_COMPONENT_SUM',
      timestamp: stamp(fixture.issuedAt),
    });
  });

  const row = await db.get<{ invoice_number: string }>(
    'SELECT invoice_number FROM invoices WHERE id = $1',
    [invoiceId],
  );
  return { invoiceId, paymentId, invoiceNumber: row!.invoice_number };
};

export const insertCreditNoteFixture = async (
  db: Database,
  fixture: CreditNoteFixture,
  invoice: InsertedInvoice,
): Promise<InsertedCreditNote> => {
  const refundId = ID('refund', fixture.key);
  const creditNoteId = ID('creditnote', fixture.key);
  const totalPaise = total(fixture);
  const gstPaise = fixture.cgstPaise + fixture.sgstPaise + fixture.igstPaise;
  const snapshot = await db.get<{
    cgst_rate_basis_points: number;
    sgst_rate_basis_points: number;
    igst_rate_basis_points: number;
  }>(
    `SELECT cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points
     FROM payment_tax_snapshots WHERE invoice_id = $1`,
    [invoice.invoiceId],
  );
  await transaction(db, async tx => {
    await tx.query(
      `INSERT INTO payment_refunds (id, payment_id, provider, provider_refund_id,
         receipt, amount_paise, currency, status, source, created_at,
         updated_at, processed_at)
       VALUES ($1, $2, 'RAZORPAY', $3, $4, $5, 'INR', 'PROCESSED',
         'FINANCE_ADMIN', $6, $6, $6)`,
      [
        refundId,
        invoice.paymentId,
        fixture.providerRefundId,
        fixture.receipt,
        totalPaise,
        stamp(fixture.refundProcessedAt),
      ],
    );
    const number = await allocateCreditNoteNumber(
      tx,
      new Date(fixture.issuedAt),
    );
    await insertCreditNoteRow(tx, {
      creditNoteId,
      number,
      invoiceId: invoice.invoiceId,
      paymentId: invoice.paymentId,
      refundId,
      fixture,
      totalPaise,
      gstPaise,
      rates: [
        Number(snapshot!.cgst_rate_basis_points),
        Number(snapshot!.sgst_rate_basis_points),
        Number(snapshot!.igst_rate_basis_points),
      ],
    });
  });
  const row = await db.get<{ credit_note_number: string }>(
    'SELECT credit_note_number FROM credit_notes WHERE id = $1',
    [creditNoteId],
  );
  return {
    creditNoteId,
    refundId,
    creditNoteNumber: row!.credit_note_number,
  };
};

const insertCreditNoteRow = (
  tx: DatabaseClient,
  input: {
    creditNoteId: string;
    number: {
      creditNoteNumber: string;
      fiscalYear: string;
      sequenceNumber: number;
    };
    invoiceId: string;
    paymentId: string;
    refundId: string;
    fixture: CreditNoteFixture;
    totalPaise: number;
    gstPaise: number;
    rates: [number, number, number];
  },
) =>
  tx.query(
    `INSERT INTO credit_notes (
       id, credit_note_number, invoice_id, payment_id, refund_id, fiscal_year,
       sequence_number, issued_at, taxable_amount_paise, cgst_paise,
       sgst_paise, igst_paise, total_gst_paise, total_amount_paise,
       cgst_rate_basis_points, sgst_rate_basis_points, igst_rate_basis_points,
       calculation_version, rounding_policy, reason, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
       $16, $17, 'v1', 'PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING',
       'REFUND_PROCESSED', $8)`,
    [
      input.creditNoteId,
      input.number.creditNoteNumber,
      input.invoiceId,
      input.paymentId,
      input.refundId,
      input.number.fiscalYear,
      input.number.sequenceNumber,
      stamp(input.fixture.issuedAt),
      input.fixture.taxablePaise,
      input.fixture.cgstPaise,
      input.fixture.sgstPaise,
      input.fixture.igstPaise,
      input.gstPaise,
      input.totalPaise,
      input.rates[0],
      input.rates[1],
      input.rates[2],
    ],
  );

export type InsertedFixtures = {
  invoices: Record<string, InsertedInvoice>;
  creditNotes: Record<string, InsertedCreditNote>;
};

// All fixtures, in a fixed order, on an empty (migrated) database
export const insertAllDocumentFixtures = async (
  db: Database,
): Promise<InsertedFixtures> => {
  const invoices: Record<string, InsertedInvoice> = {};
  const creditNotes: Record<string, InsertedCreditNote> = {};
  for (const fixture of INVOICE_FIXTURES) {
    invoices[fixture.key] = await insertInvoiceFixture(db, fixture);
  }
  for (const fixture of CREDIT_NOTE_FIXTURES) {
    creditNotes[fixture.key] = await insertCreditNoteFixture(
      db,
      fixture,
      invoices[fixture.invoiceKey],
    );
  }
  return { invoices, creditNotes };
};

// A unique id for tests that need a throwaway row key
export const freshId = () => randomUUID();
