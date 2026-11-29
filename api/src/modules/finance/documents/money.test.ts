import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DOCUMENT_ERROR, DocumentError } from './documentError.js';
import { formatBasisPoints, formatRupees, toPaise } from './money.js';

describe('toPaise', () => {
  it('accepts non-negative integers as number, bigint or digit string', () => {
    assert.equal(toPaise(0, 'x'), 0n);
    assert.equal(toPaise(11800, 'x'), 11800n);
    assert.equal(toPaise(11800n, 'x'), 11800n);
    assert.equal(toPaise('9007199254740993', 'x'), 9007199254740993n);
  });

  it('refuses negative, fractional, unsafe, non-numeric and missing values', () => {
    for (const bad of [
      -1,
      1.5,
      Number.NaN,
      Infinity,
      2 ** 53,
      '1.5',
      '-3',
      '',
      ' 1',
      '1e3',
      null,
      undefined,
      {},
      true,
      -1n,
    ]) {
      assert.throws(
        () => toPaise(bad, 'amount'),
        (error: unknown) =>
          error instanceof DocumentError &&
          error.code === DOCUMENT_ERROR.invalidAmount,
        `refuses ${String(bad)}`,
      );
    }
  });
});

describe('formatRupees', () => {
  it('uses Indian digit grouping, the rupee sign and two decimals', () => {
    assert.equal(formatRupees(0n), '₹0.00');
    assert.equal(formatRupees(1n), '₹0.01');
    assert.equal(formatRupees(99n), '₹0.99');
    assert.equal(formatRupees(100n), '₹1.00');
    assert.equal(formatRupees(99900n), '₹999.00');
    assert.equal(formatRupees(100000n), '₹1,000.00');
    assert.equal(formatRupees(11800n * 100n), '₹11,800.00');
    assert.equal(formatRupees(12345678n), '₹1,23,456.78');
    assert.equal(formatRupees(999999999n), '₹99,99,999.99');
    assert.equal(formatRupees(1000000000n), '₹1,00,00,000.00');
    assert.equal(formatRupees(123456789012n), '₹1,23,45,67,890.12');
  });

  it('never goes through floating point', () => {
    assert.equal(formatRupees(9007199254740993n), '₹9,00,71,99,25,47,409.93');
  });
});

describe('formatBasisPoints', () => {
  it('prints a rate without trailing zeros', () => {
    assert.equal(formatBasisPoints(1800), '18%');
    assert.equal(formatBasisPoints(900), '9%');
    assert.equal(formatBasisPoints(250), '2.5%');
    assert.equal(formatBasisPoints(0), '0%');
    assert.equal(formatBasisPoints(5), '0.05%');
  });
});
