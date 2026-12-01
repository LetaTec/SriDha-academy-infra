import type { LegalConfig } from '../modules/finance/documents/document.legal.js';

// TEST ONLY. Invented wording and identifiers so that tests can exercise
// ISSUE-mode rendering and storage. None of this is legal text; it must
// never be imported by production code (documents.isolation.test.ts checks)
// and never be copied into document.legal.ts. The values pass the ISSUE-mode
// gate like real ones, so they carry no placeholder words (TBD, PENDING,
// TEST ...): "(invented)" is what marks them.
export const TEST_ONLY_LEGAL_CONFIG: LegalConfig = {
  invoiceTitle: { value: 'Tax Invoice (invented)', proposed: null },
  creditNoteTitle: { value: 'Credit Note (invented)', proposed: null },
  supplierCin: { value: 'U00000XX0000XXX000000 (invented)', proposed: null },
  supplierPan: { value: 'AAAAA0000A (invented)', proposed: null },
  supplierContactEmail: { value: 'billing@invented.example', proposed: null },
  supplierContactPhone: {
    value: '+91 00000 00000 (invented)',
    proposed: null,
  },
  sacDescription: {
    value: 'Invented service description',
    proposed: null,
  },
  reverseChargeStatement: {
    value: 'Tax payable on reverse charge: No (invented)',
    proposed: null,
  },
  authorisedSignatory: {
    value: 'For the supplier, authorised signatory (invented)',
    proposed: null,
  },
  termsText: {
    value: 'Invented terms: no terms apply to this fixture.',
    proposed: null,
  },
  systemGeneratedFooter: {
    value: 'System generated invented document; issued record {number}',
    proposed: null,
  },
  creditNoteReasonLabel: {
    value: 'Invented reason: refund processed',
    proposed: null,
  },
};
