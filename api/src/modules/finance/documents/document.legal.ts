import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { findUnsupportedCharacters } from './documentText.js';

// Everything a tax invoice or credit note must state that the owner and the
// chartered accountant have NOT supplied is held here as an explicitly
// unresolved field. Nothing below is legal text written by engineering.
//
// What the code already knows is NOT here: the supplier's legal name, GSTIN,
// state and registered address, the SAC code, the rates and every amount are
// read from the stored invoice snapshot (written from SUPPLIER_CONFIG and
// the tax quote at issue time).
//
// Two render modes:
// - ISSUE: the only mode whose output may be stored. Refuses to render
//   (DOCUMENT_LEGAL_DETAILS_INCOMPLETE) while any field in
//   REQUIRED_FOR_ISSUE is unresolved. Optional unresolved fields are left
//   out, never marked.
// - SPECIMEN: for review only, never stored. Unresolved fields print a
//   visible "[PENDING: <field>]" marker and every page carries a banner.

export type DocumentKind = 'INVOICE' | 'CREDIT_NOTE';
export type RenderMode = 'ISSUE' | 'SPECIMEN';

export const LEGAL_FIELD_KEYS = [
  'invoiceTitle',
  'creditNoteTitle',
  'supplierCin',
  'supplierPan',
  'supplierContactEmail',
  'supplierContactPhone',
  'sacDescription',
  'reverseChargeStatement',
  'authorisedSignatory',
  'termsText',
  'systemGeneratedFooter',
  'creditNoteReasonLabel',
] as const;

export type LegalFieldKey = (typeof LEGAL_FIELD_KEYS)[number];

// `value` is the approved text (null while unresolved). `proposed` is an
// engineering suggestion shown only in SPECIMEN mode; it never counts as
// resolved.
export type LegalField = { value: string | null; proposed: string | null };
export type LegalConfig = Record<LegalFieldKey, LegalField>;

const unresolved = (proposed: string | null = null): LegalField => ({
  value: null,
  proposed,
});

// The production configuration: everything unresolved until the owner and
// CA decide (OWNER_DECISIONS_REQUIRED.md T4 and T14 to T17). With this,
// no real document can be issued or stored, by design.
const deepFreeze = (config: LegalConfig): LegalConfig => {
  for (const field of Object.values(config)) Object.freeze(field);
  return Object.freeze(config);
};

export const PRODUCTION_LEGAL_CONFIG: LegalConfig = deepFreeze({
  // Statutory headings; the CA must confirm the exact wording
  invoiceTitle: unresolved('Tax Invoice'),
  creditNoteTitle: unresolved('Credit Note'),
  // Not stored anywhere in the code (finance audit, section 10 item 4)
  supplierCin: unresolved(),
  supplierPan: unresolved(),
  supplierContactEmail: unresolved(),
  supplierContactPhone: unresolved(),
  // The SAC code (999293) is in the snapshot; its description appears only
  // in a code comment in gst.config.ts
  sacDescription: unresolved('Commercial training and coaching services'),
  reverseChargeStatement: unresolved(),
  authorisedSignatory: unresolved(),
  termsText: unresolved(),
  systemGeneratedFooter: unresolved(),
  // The stored reason is the code REFUND_PROCESSED; this is what the
  // customer reads
  creditNoteReasonLabel: unresolved('Refund of the amount paid'),
});

export const LEGAL_FIELD_LABELS: Record<LegalFieldKey, string> = {
  invoiceTitle: 'Document title (invoice)',
  creditNoteTitle: 'Document title (credit note)',
  supplierCin: 'Supplier CIN',
  supplierPan: 'Supplier PAN',
  supplierContactEmail: 'Supplier contact email',
  supplierContactPhone: 'Supplier contact phone',
  sacDescription: 'SAC description',
  reverseChargeStatement: 'Reverse charge statement',
  authorisedSignatory: 'Authorised signatory',
  termsText: 'Terms',
  systemGeneratedFooter: 'System-generated footer',
  creditNoteReasonLabel: 'Credit note reason label',
};

export type RequiredLegalField = { field: LegalFieldKey; source: string };

// Conservative: every field a tax invoice or credit note legally needs and
// that the code cannot supply. Contact details, PAN, terms and the footer
// are optional for the statute and are shown only when resolved.
export const REQUIRED_FOR_ISSUE: Record<
  DocumentKind,
  ReadonlyArray<RequiredLegalField>
> = {
  INVOICE: [
    {
      field: 'invoiceTitle',
      source:
        'CGST Rules 2017, rule 46: the document is a tax invoice; CA to confirm the heading wording',
    },
    {
      field: 'supplierCin',
      source:
        'Companies Act 2013, section 12(3)(c): CIN on billheads and business documents; finance audit section 10 item 4 (no CIN stored)',
    },
    {
      field: 'sacDescription',
      source:
        'CGST Rules 2017, rule 46: description of the service with its SAC; CA to confirm the wording for SAC 999293',
    },
    {
      field: 'reverseChargeStatement',
      source:
        'CGST Rules 2017, rule 46: whether tax is payable on reverse charge; CA to supply the statement',
    },
    {
      field: 'authorisedSignatory',
      source:
        'CGST Rules 2017, rule 46: signature or digital signature of the supplier or authorised representative; owner and CA to decide the form',
    },
  ],
  CREDIT_NOTE: [
    {
      field: 'creditNoteTitle',
      source:
        'CGST Act 2017, section 34 and CGST Rules, rule 53: the document is a credit note; CA to confirm the heading wording',
    },
    {
      field: 'supplierCin',
      source:
        'Companies Act 2013, section 12(3)(c): CIN on billheads and business documents; finance audit section 10 item 4 (no CIN stored)',
    },
    {
      field: 'sacDescription',
      source:
        'CGST Rules 2017, rule 53: description of the service with its SAC; CA to confirm the wording for SAC 999293',
    },
    {
      field: 'creditNoteReasonLabel',
      source:
        'CGST Act 2017, section 34: the reason a credit note is issued; the stored reason is the code REFUND_PROCESSED; owner and CA to approve the customer-facing wording (T13)',
    },
    {
      field: 'authorisedSignatory',
      source:
        'CGST Rules 2017, rule 53: signature or digital signature of the supplier or authorised representative; owner and CA to decide the form',
    },
  ],
};

const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
// Control characters other than a line feed (terms may run over lines)
const CONTROL = /[^\P{Cc}\n]/u;
// Longest accepted value per field: terms may run to pages, everything else
// is a line or two
export const MAX_LEGAL_TEXT_LENGTH = 500;
export const MAX_TERMS_LENGTH = 20_000;

// Wording that marks a value as not yet decided. Compared on a normalised
// form (NFKC, lower case, punctuation and spacing removed), so "T.B.D.",
// "to-be-confirmed" and full-width letters are the same as "TBD".
//
// - Strong phrases are placeholders anywhere in a value.
// - Weak words (test, sample, pending ...) are placeholders only when they
//   are most of the value (two words or fewer) or sit in square brackets, so
//   that real wording such as "Mock test series refunds are not allowed" is
//   accepted.
// - Whole-value stand-ins (NA, none, -) are placeholders only on their own.
// A value with fewer than two letters or digits is never real text.
const STRONG_PHRASES = [
  'tbd',
  'tba',
  'tbc',
  'todo',
  'fixme',
  'placeholder',
  'lorem ipsum',
  'to be decided',
  'to be confirmed',
  'to be determined',
  'to be supplied',
  'to be provided',
  'to be announced',
  'not yet decided',
  'not decided',
  'coming soon',
  'fill in later',
  'fill later',
];
const WEAK_WORDS = new Set([
  'test',
  'testing',
  'pending',
  'dummy',
  'sample',
  'specimen',
  'draft',
  'unresolved',
  'unknown',
]);
const STAND_INS = new Set(['na', 'none', 'nil', 'null', 'undefined', 'tbd']);

const words = (value: string): string[] =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(word => word.length > 0);

const isPlaceholderText = (value: string): boolean => {
  const list = words(value);
  const compact = list.join('');
  if (compact.length < 2) return true;
  if (STAND_INS.has(compact) || /^x+$/.test(compact)) return true;
  const spaced = ` ${list.join(' ')} `;
  if (STRONG_PHRASES.some(phrase => spaced.includes(` ${phrase} `))) {
    return true;
  }
  // dotted or hyphenated spellings: t.b.d. -> "t b d"
  if (STRONG_PHRASES.some(phrase => compact === phrase.replaceAll(' ', ''))) {
    return true;
  }
  if (list.some(word => /^x{3,}$/.test(word))) return true;
  const bracketed = /[[({<][^\])}>]*[\])}>]/gu;
  for (const part of value.normalize('NFKC').match(bracketed) ?? []) {
    if (words(part).some(word => WEAK_WORDS.has(word))) return true;
  }
  return list.length <= 2 && list.some(word => WEAK_WORDS.has(word));
};

const isBlankValue = (value: string): boolean =>
  value.replace(INVISIBLE, '').trim().length === 0;

export const isResolved = (field: LegalField): boolean =>
  field.value !== null && !isBlankValue(field.value);

export type LegalProblemKind =
  | 'UNRESOLVED'
  | 'BLANK'
  | 'PLACEHOLDER'
  | 'INVALID_CHARACTERS'
  | 'UNSUPPORTED_CHARACTERS'
  | 'TOO_LONG';
export type LegalProblem = { field: LegalFieldKey; problem: LegalProblemKind };

const problemWithValue = (
  field: LegalFieldKey,
  value: string,
): LegalProblemKind | null => {
  if (isBlankValue(value)) return 'BLANK';
  if (INVISIBLE.test(value) || CONTROL.test(value)) {
    INVISIBLE.lastIndex = 0;
    return 'INVALID_CHARACTERS';
  }
  INVISIBLE.lastIndex = 0;
  if (
    value.length >
    (field === 'termsText' ? MAX_TERMS_LENGTH : MAX_LEGAL_TEXT_LENGTH)
  ) {
    return 'TOO_LONG';
  }
  if (findUnsupportedCharacters(value).count > 0) {
    return 'UNSUPPORTED_CHARACTERS';
  }
  if (isPlaceholderText(value)) return 'PLACEHOLDER';
  return null;
};

// Everything wrong with the legal text that would be printed on a document
// of this kind: required fields that are unresolved, and ANY resolved field
// (required or optional) that is blank, a placeholder, carries invisible or
// undrawable characters, or is too long. An unresolved optional field is
// not a problem: it is left out.
export const findLegalProblems = (
  kind: DocumentKind,
  config: LegalConfig,
): LegalProblem[] => {
  const required = new Set<LegalFieldKey>(
    REQUIRED_FOR_ISSUE[kind].map(item => item.field),
  );
  const problems: LegalProblem[] = [];
  for (const field of LEGAL_FIELD_KEYS) {
    const value = config[field].value;
    if (value === null) {
      if (required.has(field)) problems.push({ field, problem: 'UNRESOLVED' });
      continue;
    }
    const problem = problemWithValue(field, value);
    if (problem && (required.has(field) || problem !== 'BLANK')) {
      problems.push({ field, problem });
    }
  }
  return problems;
};

export const unresolvedLegalFields = (
  kind: DocumentKind,
  config: LegalConfig,
): LegalFieldKey[] =>
  REQUIRED_FOR_ISSUE[kind]
    .filter(item => !isResolved(config[item.field]))
    .map(item => item.field);

export const assertLegalComplete = (
  kind: DocumentKind,
  config: LegalConfig,
): void => {
  const problems = findLegalProblems(kind, config);
  if (problems.length > 0) {
    const fields = [...new Set(problems.map(item => item.field))];
    throw new DocumentError(
      DOCUMENT_ERROR.legalDetailsIncomplete,
      `Legal details required to issue a ${kind === 'INVOICE' ? 'tax invoice' : 'credit note'} are unresolved or not acceptable: ${problems.map(item => `${item.field} (${item.problem})`).join(', ')}`,
      { fields, problems },
    );
  }
};

export const pendingMarker = (field: LegalFieldKey): string =>
  `[PENDING: ${field}]`;

// The text to print for a legal field: the approved value; in SPECIMEN
// mode a visible marker (with the proposed wording) when unresolved; in
// ISSUE mode null for an unresolved optional field (it is left out)
export const legalText = (
  config: LegalConfig,
  field: LegalFieldKey,
  mode: RenderMode,
): string | null => {
  const entry = config[field];
  if (isResolved(entry)) return entry.value!.trim();
  if (mode === 'ISSUE') return null;
  return entry.proposed
    ? `${pendingMarker(field)} (proposed, not approved: ${entry.proposed})`
    : pendingMarker(field);
};
