import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertLegalComplete,
  findLegalProblems,
  LEGAL_FIELD_KEYS,
  type LegalConfig,
  PRODUCTION_LEGAL_CONFIG,
  REQUIRED_FOR_ISSUE,
  legalText,
  pendingMarker,
  unresolvedLegalFields,
} from './document.legal.js';
import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { TEST_ONLY_LEGAL_CONFIG } from '../../../test/documentLegalConfig.js';

describe('legal fields', () => {
  it('ships with every field unresolved: no placeholder is silently a real value', () => {
    for (const key of LEGAL_FIELD_KEYS) {
      assert.equal(
        PRODUCTION_LEGAL_CONFIG[key].value,
        null,
        `${key} is unresolved in the production configuration`,
      );
    }
  });

  it('lists, with its source, every field required to issue each document', () => {
    for (const kind of ['INVOICE', 'CREDIT_NOTE'] as const) {
      const required = REQUIRED_FOR_ISSUE[kind];
      assert.ok(required.length >= 4);
      for (const item of required) {
        assert.ok(LEGAL_FIELD_KEYS.includes(item.field));
        assert.ok(item.source.length > 10, `${item.field} names its source`);
      }
    }
  });

  it('refuses to issue while a required field is unresolved, naming the fields', () => {
    for (const kind of ['INVOICE', 'CREDIT_NOTE'] as const) {
      assert.throws(
        () => assertLegalComplete(kind, PRODUCTION_LEGAL_CONFIG),
        (error: unknown) =>
          error instanceof DocumentError &&
          error.code === DOCUMENT_ERROR.legalDetailsIncomplete &&
          Array.isArray(error.details.fields) &&
          error.details.fields.length === REQUIRED_FOR_ISSUE[kind].length,
      );
    }
  });

  it('treats a blank or whitespace value as unresolved, and a proposed value as unresolved', () => {
    const config = {
      ...TEST_ONLY_LEGAL_CONFIG,
      supplierCin: { value: '   ', proposed: null },
      invoiceTitle: { value: null, proposed: 'Tax Invoice' },
    };
    assert.deepEqual(unresolvedLegalFields('INVOICE', config).sort(), [
      'invoiceTitle',
      'supplierCin',
    ]);
  });

  it('accepts a configuration with every required field resolved (test-only values)', () => {
    assert.doesNotThrow(() =>
      assertLegalComplete('INVOICE', TEST_ONLY_LEGAL_CONFIG),
    );
    assert.doesNotThrow(() =>
      assertLegalComplete('CREDIT_NOTE', TEST_ONLY_LEGAL_CONFIG),
    );
  });

  it('shows a visible marker for an unresolved field in SPECIMEN mode and nothing in ISSUE mode', () => {
    assert.equal(
      legalText(PRODUCTION_LEGAL_CONFIG, 'supplierPan', 'SPECIMEN'),
      pendingMarker('supplierPan'),
    );
    assert.match(pendingMarker('supplierPan'), /^\[PENDING: .+\]$/);
    assert.equal(
      legalText(PRODUCTION_LEGAL_CONFIG, 'supplierPan', 'ISSUE'),
      null,
    );
    assert.equal(
      legalText(TEST_ONLY_LEGAL_CONFIG, 'supplierPan', 'ISSUE'),
      TEST_ONLY_LEGAL_CONFIG.supplierPan.value,
    );
  });

  it('SPECIMEN mode shows the proposed wording next to the marker', () => {
    const text = legalText(
      PRODUCTION_LEGAL_CONFIG,
      'creditNoteReasonLabel',
      'SPECIMEN',
    )!;
    assert.ok(text.startsWith('[PENDING: creditNoteReasonLabel'));
    assert.ok(text.includes('proposed'));
  });

  it('ships frozen: the production configuration cannot be edited at run time', () => {
    assert.ok(Object.isFrozen(PRODUCTION_LEGAL_CONFIG));
    for (const key of LEGAL_FIELD_KEYS) {
      assert.ok(Object.isFrozen(PRODUCTION_LEGAL_CONFIG[key]), key);
    }
    assert.throws(() => {
      (PRODUCTION_LEGAL_CONFIG.supplierCin as { value: string | null }).value =
        'U12345MH2020PTC123456';
    });
  });
});

const withValue = (
  field: keyof LegalConfig,
  value: string | null,
): LegalConfig => ({
  ...TEST_ONLY_LEGAL_CONFIG,
  [field]: { value, proposed: null },
});

const problemFor = (config: LegalConfig, field: string) =>
  findLegalProblems('INVOICE', config).find(p => p.field === field)?.problem;

describe('the ISSUE-mode legal gate', () => {
  it('rejects empty, whitespace-only and invisible-only values as blank', () => {
    for (const blank of [
      '',
      ' ',
      ' \t\n ',
      '\u200B',
      '\u2060\uFEFF',
      '\u00A0',
    ]) {
      const config = withValue('supplierCin', blank);
      assert.equal(
        problemFor(config, 'supplierCin'),
        'BLANK',
        JSON.stringify(blank),
      );
      assert.throws(() => assertLegalComplete('INVOICE', config));
    }
  });

  it('rejects unresolved fields and says so', () => {
    assert.equal(
      problemFor(withValue('supplierCin', null), 'supplierCin'),
      'UNRESOLVED',
    );
  });

  it('rejects known placeholder wording in any case, inside any text', () => {
    for (const placeholder of [
      'TBD',
      'tbd',
      'TBC',
      'To be confirmed',
      'to be decided by the CA',
      'PENDING',
      '[PENDING: supplierCin]',
      'TEST',
      'Test',
      'test-only',
      'U00000XX0000XXX000000 [TEST-ONLY]',
      'testing',
      'Placeholder',
      'Lorem ipsum',
      'XXX',
      'xxxx',
      'TODO',
      'FIXME',
      'dummy',
      'sample',
      'specimen',
      'N/A',
    ]) {
      const config = withValue('supplierCin', placeholder);
      assert.equal(
        problemFor(config, 'supplierCin'),
        'PLACEHOLDER',
        `"${placeholder}" is a placeholder`,
      );
      assert.throws(
        () => assertLegalComplete('INVOICE', config),
        (error: unknown) =>
          error instanceof DocumentError &&
          error.code === DOCUMENT_ERROR.legalDetailsIncomplete &&
          JSON.stringify(error.details).includes('PLACEHOLDER'),
      );
    }
  });

  it('does not reject real wording that merely contains those letters', () => {
    for (const real of [
      'Commercial training and coaching services',
      'Contest and attested copies, latest edition',
      'U74999MH2020PTC123456',
      'Tax payable on reverse charge: No',
      'Authorised signatory, for SriDha Academy',
    ]) {
      assert.equal(
        problemFor(withValue('sacDescription', real), 'sacDescription'),
        undefined,
        real,
      );
    }
  });

  it('applies to optional fields that carry a value, and leaves unresolved optional fields out', () => {
    assert.equal(
      problemFor(withValue('supplierPan', 'TBD'), 'supplierPan'),
      'PLACEHOLDER',
    );
    assert.equal(
      problemFor(withValue('termsText', 'Terms pending'), 'termsText'),
      'PLACEHOLDER',
    );
    assert.equal(
      problemFor(withValue('supplierPan', null), 'supplierPan'),
      undefined,
    );
    assert.doesNotThrow(() =>
      assertLegalComplete('INVOICE', withValue('supplierPan', null)),
    );
  });

  it('rejects bidirectional and invisible characters, unsupported characters and over-long text', () => {
    assert.equal(
      problemFor(
        withValue('authorisedSignatory', 'For SriDha\u202E hsa'),
        'authorisedSignatory',
      ),
      'INVALID_CHARACTERS',
    );
    assert.equal(
      problemFor(
        withValue('authorisedSignatory', '中文 signatory'),
        'authorisedSignatory',
      ),
      'UNSUPPORTED_CHARACTERS',
    );
    assert.equal(
      problemFor(withValue('termsText', 'x'.repeat(20_001)), 'termsText'),
      'TOO_LONG',
    );
    assert.equal(
      problemFor(withValue('termsText', 'word '.repeat(2000)), 'termsText'),
      undefined,
      'long terms are accepted',
    );
    assert.equal(
      problemFor(
        withValue('sacDescription', 'x'.repeat(501)),
        'sacDescription',
      ),
      'TOO_LONG',
    );
  });

  it('accepts the invented configuration the tests use, because it holds no placeholder words', () => {
    for (const kind of ['INVOICE', 'CREDIT_NOTE'] as const) {
      assert.deepEqual(findLegalProblems(kind, TEST_ONLY_LEGAL_CONFIG), []);
    }
  });

  it('rejects the placeholder spellings the first version let through', () => {
    for (const placeholder of [
      'T.B.D.',
      'to-be-confirmed',
      'To  be  confirmed',
      'Not yet decided',
      'Draft',
      'coming soon',
      'Fill in later',
      'unresolved',
      '-',
      '...',
      '?',
      '\u2014',
      'NA',
      'N.A.',
      'none',
      'xx',
      'TBD',
    ]) {
      assert.equal(
        problemFor(withValue('supplierCin', placeholder), 'supplierCin'),
        'PLACEHOLDER',
        JSON.stringify(placeholder),
      );
    }
  });

  it('rejects full-width look-alikes of a placeholder (they are not drawable text either)', () => {
    assert.notEqual(
      problemFor(withValue('supplierCin', '\uFF34\uFF22\uFF24'), 'supplierCin'),
      undefined,
    );
  });

  it('accepts real education-business wording that merely contains words like test, sample or pending', () => {
    for (const real of [
      'Mock test series refunds are not allowed',
      'Refund pending for 7 days is not payable',
      'Sample papers are free of charge',
      'Testing fee applies to each attempt',
      'Fees are payable within 7 days of the invoice date',
    ]) {
      assert.equal(
        problemFor(withValue('termsText', real), 'termsText'),
        undefined,
        real,
      );
    }
  });
});
