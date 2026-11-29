import type { Database } from '../db/client.js';
import type { ExtractedPdf } from './pdfText.js';

// TEST ONLY. Reads what a stored invoice or credit note says out of the
// DATABASE (raw SQL, not the document model) and compares it with the text
// extracted from the PDF itself. It formats amounts with its own function
// so that a fault in the production formatter cannot hide itself.

const grouped = (paise: bigint): string => {
  const rupees = paise / 100n;
  const digits = rupees.toString();
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const head = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const whole = rest ? `${head},${last3}` : last3;
  return `₹${whole}.${(paise % 100n).toString().padStart(2, '0')}`;
};
export const rupeesText = (paise: bigint | number | string): string =>
  grouped(BigInt(paise));

export type Taxes = { cgst: bigint; sgst: bigint; igst: bigint };
export type ExpectedInvoice = {
  kind: 'INVOICE';
  number: string;
  supplierGstin: string;
  recipientName: string;
  recipientBusinessName: string | null;
  recipientGstin: string | null;
  taxable: bigint;
  totalGst: bigint;
  total: bigint;
  taxes: Taxes;
};
export type ExpectedCreditNote = {
  kind: 'CREDIT_NOTE';
  number: string;
  invoiceNumber: string;
  originalTotal: bigint;
  creditedToDate: bigint;
  remaining: bigint;
  taxable: bigint;
  totalGst: bigint;
  total: bigint;
  taxes: Taxes;
};

type Row = Record<string, unknown>;
const big = (value: unknown): bigint => BigInt(String(value));

export const expectedInvoice = async (
  db: Database,
  invoiceId: string,
): Promise<ExpectedInvoice> => {
  const row = (await db.get<Row>(
    `SELECT i.invoice_number, s.supplier_gstin, s.recipient_name,
            s.recipient_business_name, s.recipient_gstin,
            s.taxable_amount_paise, s.cgst_paise, s.sgst_paise, s.igst_paise,
            s.total_gst_paise, s.total_amount_paise
       FROM invoices i JOIN payment_tax_snapshots s ON s.invoice_id = i.id
      WHERE i.id = $1`,
    [invoiceId],
  ))!;
  return {
    kind: 'INVOICE',
    number: String(row.invoice_number),
    supplierGstin: String(row.supplier_gstin),
    recipientName: String(row.recipient_name),
    recipientBusinessName: row.recipient_business_name
      ? String(row.recipient_business_name)
      : null,
    recipientGstin: row.recipient_gstin ? String(row.recipient_gstin) : null,
    taxable: big(row.taxable_amount_paise),
    totalGst: big(row.total_gst_paise),
    total: big(row.total_amount_paise),
    taxes: {
      cgst: big(row.cgst_paise),
      sgst: big(row.sgst_paise),
      igst: big(row.igst_paise),
    },
  };
};

export const expectedCreditNote = async (
  db: Database,
  creditNoteId: string,
): Promise<ExpectedCreditNote> => {
  const row = (await db.get<Row>(
    `SELECT c.credit_note_number, i.invoice_number, c.taxable_amount_paise,
            c.cgst_paise, c.sgst_paise, c.igst_paise, c.total_gst_paise,
            c.total_amount_paise
       FROM credit_notes c JOIN invoices i ON i.id = c.invoice_id
      WHERE c.id = $1`,
    [creditNoteId],
  ))!;
  const position = (await db.get<Row>(
    `SELECT i.total_amount_paise AS original,
            (SELECT COALESCE(SUM(c2.total_amount_paise), 0)
               FROM credit_notes c2
              WHERE c2.invoice_id = c.invoice_id
                AND (c2.issued_at < c.issued_at
                     OR (c2.issued_at = c.issued_at AND c2.id <= c.id))) AS to_date
       FROM credit_notes c
       JOIN (SELECT inv.id, s.total_amount_paise
               FROM invoices inv JOIN payment_tax_snapshots s ON s.invoice_id = inv.id) i
         ON i.id = c.invoice_id
      WHERE c.id = $1`,
    [creditNoteId],
  ))!;
  const originalTotal = big(position.original);
  const creditedToDate = big(position.to_date);
  return {
    kind: 'CREDIT_NOTE',
    number: String(row.credit_note_number),
    invoiceNumber: String(row.invoice_number),
    originalTotal,
    creditedToDate,
    remaining: originalTotal - creditedToDate,
    taxable: big(row.taxable_amount_paise),
    totalGst: big(row.total_gst_paise),
    total: big(row.total_amount_paise),
    taxes: {
      cgst: big(row.cgst_paise),
      sgst: big(row.sgst_paise),
      igst: big(row.igst_paise),
    },
  };
};

const AMOUNT = '(₹[\\d,]+\\.\\d\\d)';

// Tax rows as the page states them: name, rate, then amounts (an invoice
// row also states the taxable value it applies to; the last amount is the
// tax). Returns name -> the tax amount printed.
const printedTaxes = (
  text: string,
  kind: 'INVOICE' | 'CREDIT_NOTE',
): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  const pattern = new RegExp(
    `\\b(CGST|SGST|IGST)\\s+[\\d.]+%\\s+${AMOUNT}(?:\\s+${AMOUNT})?`,
    'g',
  );
  for (const match of text.matchAll(pattern)) {
    const amount = kind === 'INVOICE' ? (match[3] ?? match[2]!) : match[2]!;
    out.set(match[1]!, [...(out.get(match[1]!) ?? []), amount]);
  }
  return out;
};

const printedAfter = (text: string, label: string): string[] =>
  [...text.matchAll(new RegExp(`${label}\\s+${AMOUNT}`, 'g'))].map(m => m[1]!);

// Every way the extracted text disagrees with the database record. An empty
// list means the page states exactly what the record says.
export const discrepancies = (
  extracted: ExtractedPdf,
  expected: ExpectedInvoice | ExpectedCreditNote,
): string[] => {
  const text = extracted.text;
  const problems: string[] = [];
  const expectText = (label: string, value: string) => {
    if (!text.includes(value))
      problems.push(`${label}: "${value}" not on the page`);
  };
  expectText('number', expected.number);
  if (expected.kind === 'INVOICE') {
    expectText('supplier GSTIN', expected.supplierGstin);
    expectText('recipient name', expected.recipientName);
    if (expected.recipientBusinessName) {
      expectText('recipient business', expected.recipientBusinessName);
    }
    if (expected.recipientGstin)
      expectText('recipient GSTIN', expected.recipientGstin);
  } else {
    expectText('original invoice number', expected.invoiceNumber);
  }

  const printed = printedTaxes(text, expected.kind);
  for (const [name, amount] of [
    ['CGST', expected.taxes.cgst],
    ['SGST', expected.taxes.sgst],
    ['IGST', expected.taxes.igst],
  ] as const) {
    const shown = printed.get(name) ?? [];
    // A tax with no amount is not shown at all (intra: CGST and SGST;
    // inter: IGST)
    const expectedRow =
      name === 'IGST' ? expected.taxes.igst > 0n : expected.taxes.igst === 0n;
    if (!expectedRow) {
      if (shown.length > 0)
        problems.push(`${name} is printed but the record has no ${name} row`);
      continue;
    }
    if (shown.length !== 1) {
      problems.push(`${name}: printed ${shown.length} times`);
    } else if (shown[0] !== rupeesText(amount)) {
      problems.push(
        `${name}: page says ${shown[0]}, record says ${rupeesText(amount)}`,
      );
    }
  }

  const labels =
    expected.kind === 'INVOICE'
      ? ([
          ['Taxable value', expected.taxable],
          ['Total GST', expected.totalGst],
          ['Invoice total', expected.total],
        ] as const)
      : ([
          ['Taxable value credited', expected.taxable],
          ['GST credited', expected.totalGst],
          ['Total credited', expected.total],
          ['Original invoice total', expected.originalTotal],
          ['Credited to date', expected.creditedToDate],
          ['Remaining invoice balance', expected.remaining],
        ] as const);
  for (const [label, amount] of labels) {
    const shown = printedAfter(text, label);
    if (shown.length !== 1 || shown[0] !== rupeesText(amount)) {
      problems.push(
        `${label}: page says ${shown.join(' / ') || 'nothing'}, record says ${rupeesText(amount)}`,
      );
    }
  }
  return problems;
};
