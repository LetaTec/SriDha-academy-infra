import {
  legalText,
  type LegalConfig,
  type LegalFieldKey,
  type RenderMode,
} from './document.legal.js';
import type { InvoiceDocumentModel, RecipientModel } from './documentModel.js';
import { formatBasisPoints, formatRupees } from './money.js';
import type { PartyBlock } from './documentLayout.js';

// Wording and structure shared by the invoice and the credit note.

export const NOT_RECORDED = '(not recorded)';

export const SPECIMEN_BANNER = {
  INVOICE: 'SPECIMEN, NOT A TAX INVOICE',
  CREDIT_NOTE: 'SPECIMEN, NOT A CREDIT NOTE',
} as const;

// One resolver for every legal field on a page: the approved text, a visible
// marker (specimen), or null (issue mode, optional field left out)
export type Legal = (field: LegalFieldKey) => string | null;

export const legalResolver =
  (config: LegalConfig, mode: RenderMode): Legal =>
  field =>
    legalText(config, field, mode);

// "{number}" in approved footer wording becomes the document number
export const withNumber = (wording: string, number: string): string =>
  wording.replaceAll('{number}', number);

export const formatSupplyType = (supplyType: string): string =>
  supplyType === 'INTER_STATE' ? 'Inter-state supply' : 'Intra-state supply';

export const supplierBlock = (
  model: InvoiceDocumentModel,
  legal: Legal,
): PartyBlock => {
  const lines: Array<[string, boolean]> = [
    [model.supplier.legalName, true],
    [`GSTIN: ${model.supplier.gstin}`, false],
    [
      `State: ${model.supplier.stateName ?? ''} (${model.supplier.stateCode})`,
      false,
    ],
    [model.supplier.address, false],
  ];
  const optional: Array<[string, LegalFieldKey]> = [
    ['CIN', 'supplierCin'],
    ['PAN', 'supplierPan'],
    ['Email', 'supplierContactEmail'],
    ['Phone', 'supplierContactPhone'],
  ];
  for (const [label, field] of optional) {
    const value = legal(field);
    if (value !== null) lines.push([`${label}: ${value}`, false]);
  }
  return { heading: 'SUPPLIER', lines };
};

export const recipientBlock = (recipient: RecipientModel): PartyBlock => {
  const lines: Array<[string, boolean]> = [];
  if (recipient.customerType === 'BUSINESS') {
    lines.push([recipient.businessName ?? '', true]);
    lines.push([`Contact: ${recipient.name ?? ''}`, false]);
    lines.push([`GSTIN: ${recipient.gstin ?? ''}`, false]);
    if (recipient.purchaseOrderReference) {
      lines.push([`PO reference: ${recipient.purchaseOrderReference}`, false]);
    }
  } else {
    lines.push([recipient.name ?? '', true]);
  }
  lines.push([recipient.addressLine1 ?? '', false]);
  if (recipient.addressLine2) lines.push([recipient.addressLine2, false]);
  lines.push([
    `${recipient.city ?? ''}, ${recipient.state ?? ''} - ${recipient.pinCode ?? ''}`,
    false,
  ]);
  lines.push([
    `State: ${recipient.state ?? ''} (${recipient.stateCode ?? ''})`,
    false,
  ]);
  lines.push([`Email: ${recipient.email ?? ''}`, false]);
  lines.push([`Mobile: ${recipient.mobile ?? ''}`, false]);
  return { heading: 'RECIPIENT (BILLED TO)', lines };
};

export type TaxRow = { name: string; rate: string; amount: string };

// CGST and SGST for an intra-state supply, IGST for an inter-state one
export const taxRows = (model: InvoiceDocumentModel): TaxRow[] =>
  model.supplyType === 'INTER_STATE'
    ? [
        {
          name: 'IGST',
          rate: formatBasisPoints(model.rates.igstBasisPoints),
          amount: formatRupees(model.amounts.igst),
        },
      ]
    : [
        {
          name: 'CGST',
          rate: formatBasisPoints(model.rates.cgstBasisPoints),
          amount: formatRupees(model.amounts.cgst),
        },
        {
          name: 'SGST',
          rate: formatBasisPoints(model.rates.sgstBasisPoints),
          amount: formatRupees(model.amounts.sgst),
        },
      ];
