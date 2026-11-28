import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  calculateCreditNoteTax,
  CREDIT_NOTE_ROUNDING_POLICY,
  type CreditNoteAmounts,
} from './gst.creditNote.js';
import { calculateGst } from './gst.calculator.js';
import { GST_ERROR_CODE, GstCalculationError } from './gst.types.js';

const ZERO: CreditNoteAmounts = {
  taxableAmountPaise: 0,
  cgstPaise: 0,
  sgstPaise: 0,
  igstPaise: 0,
  totalGstPaise: 0,
  totalAmountPaise: 0,
};

const invoice = (taxable: number, intraState: boolean): CreditNoteAmounts => {
  const gst = calculateGst({
    taxableAmountPaise: taxable,
    supplierStateCode: '08',
    placeOfSupplyStateCode: intraState ? '08' : '27',
    customerType: 'INDIVIDUAL',
    sacCode: '999293',
    gstRateBasisPoints: 1800,
    pricingMode: 'EXCLUSIVE',
  });
  return {
    taxableAmountPaise: gst.taxableAmountPaise,
    cgstPaise: gst.cgstPaise,
    sgstPaise: gst.sgstPaise,
    igstPaise: gst.igstPaise,
    totalGstPaise: gst.totalGstPaise,
    totalAmountPaise: gst.totalAmountPaise,
  };
};

const add = (
  a: CreditNoteAmounts,
  b: CreditNoteAmounts,
): CreditNoteAmounts => ({
  taxableAmountPaise: a.taxableAmountPaise + b.taxableAmountPaise,
  cgstPaise: a.cgstPaise + b.cgstPaise,
  sgstPaise: a.sgstPaise + b.sgstPaise,
  igstPaise: a.igstPaise + b.igstPaise,
  totalGstPaise: a.totalGstPaise + b.totalGstPaise,
  totalAmountPaise: a.totalAmountPaise + b.totalAmountPaise,
});

const assertInvariants = (note: CreditNoteAmounts) => {
  assert.equal(
    note.cgstPaise + note.sgstPaise + note.igstPaise,
    note.totalGstPaise,
  );
  assert.equal(
    note.taxableAmountPaise + note.totalGstPaise,
    note.totalAmountPaise,
  );
  for (const value of Object.values(note)) {
    assert.ok(Number.isSafeInteger(value) && value >= 0);
  }
};

const rejectsWith = (work: () => unknown, code: string) =>
  assert.throws(
    work,
    error => error instanceof GstCalculationError && error.code === code,
  );

// A small seeded generator, so a failure repeats
const prng = (seed: number) => () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

describe('credit note tax calculation', () => {
  it('names its rounding policy distinctly from the invoice policy', () => {
    assert.equal(
      CREDIT_NOTE_ROUNDING_POLICY,
      'PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING',
    );
  });

  it('credits a full refund as exactly the invoice, intra and inter state', () => {
    for (const intra of [true, false]) {
      const snapshot = invoice(100000, intra);
      const note = calculateCreditNoteTax({
        snapshot,
        creditedSoFar: ZERO,
        refundAmountPaise: snapshot.totalAmountPaise,
      });
      assert.deepEqual(note, snapshot);
    }
  });

  it('10,000.00 invoice: 2,000.00 then 1,500.00 leaves 6,500.00 uncredited, tax proportional', () => {
    // 8,474.58 + 18% GST = 10,000.00 (GST 1,525.42 in two equal halves)
    const snapshot = invoice(847458, true);
    assert.equal(snapshot.totalAmountPaise, 1000000);
    const total = snapshot.totalAmountPaise;
    const first = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: ZERO,
      refundAmountPaise: 200000,
    });
    const second = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: first,
      refundAmountPaise: 150000,
    });
    assertInvariants(first);
    assertInvariants(second);
    assert.equal(first.totalAmountPaise, 200000);
    assert.equal(second.totalAmountPaise, 150000);
    assert.equal(total - add(first, second).totalAmountPaise, 650000);
    // tax is the proportional share of the invoice's GST, within a paisa
    const expectedGst = (350000 * snapshot.totalGstPaise) / total;
    assert.ok(Math.abs(add(first, second).totalGstPaise - expectedGst) <= 1);
  });

  it('10,000.00 invoice: 2,000.00 then 8,000.00 adds up to the invoice exactly', () => {
    const snapshot = invoice(847458, true);
    assert.equal(snapshot.totalAmountPaise, 1000000);
    const first = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: ZERO,
      refundAmountPaise: 200000,
    });
    const second = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: first,
      refundAmountPaise: snapshot.totalAmountPaise - 200000,
    });
    assert.deepEqual(add(first, second), snapshot);
    assertInvariants(second);
  });

  it('splits an odd paisa of GST between CGST and SGST and still ends exactly', () => {
    const snapshot = invoice(10001, true); // GST 1800.18 -> 1800 with equal halves
    let credited = ZERO;
    for (const refund of [1, 1, 3, 7, 11]) {
      const note = calculateCreditNoteTax({
        snapshot,
        creditedSoFar: credited,
        refundAmountPaise: refund,
      });
      assertInvariants(note);
      credited = add(credited, note);
      assert.ok(Math.abs(credited.cgstPaise - credited.sgstPaise) <= 1);
    }
    const rest = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: credited,
      refundAmountPaise: snapshot.totalAmountPaise - credited.totalAmountPaise,
    });
    assert.deepEqual(add(credited, rest), snapshot);
  });

  it('handles 1-paise refunds with no GST in them and without a negative taxable part', () => {
    for (const intra of [true, false]) {
      const snapshot = invoice(333, intra);
      const note = calculateCreditNoteTax({
        snapshot,
        creditedSoFar: ZERO,
        refundAmountPaise: 1,
      });
      assertInvariants(note);
      assert.equal(note.totalAmountPaise, 1);
    }
  });

  it('never exceeds the invoice when many small refunds sum to it (seeded, intra and inter state)', () => {
    const random = prng(20261129);
    for (let round = 0; round < 300; round++) {
      const intra = round % 2 === 0;
      const taxable = 1 + Math.floor(random() * 2_000_000);
      const snapshot = invoice(taxable, intra);
      let credited = ZERO;
      while (credited.totalAmountPaise < snapshot.totalAmountPaise) {
        const remaining = snapshot.totalAmountPaise - credited.totalAmountPaise;
        const size =
          random() < 0.5
            ? 1 + Math.floor(random() * 9)
            : 1 + Math.floor(random() * remaining);
        const refund = Math.min(size, remaining);
        const note = calculateCreditNoteTax({
          snapshot,
          creditedSoFar: credited,
          refundAmountPaise: refund,
        });
        assertInvariants(note);
        assert.equal(note.totalAmountPaise, refund);
        credited = add(credited, note);
        assert.ok(credited.cgstPaise <= snapshot.cgstPaise);
        assert.ok(credited.sgstPaise <= snapshot.sgstPaise);
        assert.ok(credited.igstPaise <= snapshot.igstPaise);
        assert.ok(credited.taxableAmountPaise <= snapshot.taxableAmountPaise);
      }
      assert.deepEqual(credited, snapshot);
    }
  });

  it('survives the sequence that breaks a per-refund rounding rule (29 refunds of 4 paise on 1.18)', () => {
    const snapshot = invoice(100, false); // 118 paise, IGST 18
    let credited = ZERO;
    for (let index = 0; index < 29; index++) {
      credited = add(
        credited,
        calculateCreditNoteTax({
          snapshot,
          creditedSoFar: credited,
          refundAmountPaise: 4,
        }),
      );
    }
    assert.equal(credited.totalAmountPaise, 116);
    assert.ok(credited.igstPaise <= 18);
    const last = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: credited,
      refundAmountPaise: 2,
    });
    assert.deepEqual(add(credited, last), snapshot);
  });

  it('rounds the GST share half-up and gives an odd paisa to CGST (pinned values)', () => {
    const snapshot = invoice(100, true); // 118 paise: CGST 9, SGST 9
    assert.equal(snapshot.totalAmountPaise, 118);
    // 11 of 118 carries 1.68 paise of GST: rounds up to 2, one each
    assert.deepEqual(
      calculateCreditNoteTax({
        snapshot,
        creditedSoFar: ZERO,
        refundAmountPaise: 11,
      }),
      {
        taxableAmountPaise: 9,
        cgstPaise: 1,
        sgstPaise: 1,
        igstPaise: 0,
        totalGstPaise: 2,
        totalAmountPaise: 11,
      },
    );
    // 18 of 118 carries 2.75 paise: rounds up to 3, CGST takes the odd one
    assert.deepEqual(
      calculateCreditNoteTax({
        snapshot,
        creditedSoFar: ZERO,
        refundAmountPaise: 18,
      }),
      {
        taxableAmountPaise: 15,
        cgstPaise: 2,
        sgstPaise: 1,
        igstPaise: 0,
        totalGstPaise: 3,
        totalAmountPaise: 18,
      },
    );
    // 7 of 118 carries 1.07 paise: rounds down to 1 (not half-up territory)
    assert.equal(
      calculateCreditNoteTax({
        snapshot,
        creditedSoFar: ZERO,
        refundAmountPaise: 7,
      }).totalGstPaise,
      1,
    );
    // inter-state: all of it is IGST
    const inter = invoice(100, false);
    assert.equal(
      calculateCreditNoteTax({
        snapshot: inter,
        creditedSoFar: ZERO,
        refundAmountPaise: 11,
      }).igstPaise,
      2,
    );
  });

  it('throws, rather than credit a negative taxable value, when earlier credit was all taxable value', () => {
    const snapshot = invoice(1000, true);
    // Everything credited so far was taxable value, none of it GST
    const credited: CreditNoteAmounts = {
      ...ZERO,
      taxableAmountPaise: snapshot.taxableAmountPaise,
      totalAmountPaise: snapshot.taxableAmountPaise,
    };
    rejectsWith(
      () =>
        calculateCreditNoteTax({
          snapshot,
          creditedSoFar: credited,
          refundAmountPaise: 10,
        }),
      GST_ERROR_CODE.creditExceedsComponent,
    );
  });

  it('rejects zero, negative, fractional and over-remaining refunds', () => {
    const snapshot = invoice(10000, true);
    for (const bad of [0, -5, 1.5, Number.NaN]) {
      rejectsWith(
        () =>
          calculateCreditNoteTax({
            snapshot,
            creditedSoFar: ZERO,
            refundAmountPaise: bad,
          }),
        GST_ERROR_CODE.invalidRefundAmount,
      );
    }
    rejectsWith(
      () =>
        calculateCreditNoteTax({
          snapshot,
          creditedSoFar: ZERO,
          refundAmountPaise: snapshot.totalAmountPaise + 1,
        }),
      GST_ERROR_CODE.refundExceedsRemaining,
    );
    const first = calculateCreditNoteTax({
      snapshot,
      creditedSoFar: ZERO,
      refundAmountPaise: 5000,
    });
    rejectsWith(
      () =>
        calculateCreditNoteTax({
          snapshot,
          creditedSoFar: first,
          refundAmountPaise: snapshot.totalAmountPaise - 5000 + 1,
        }),
      GST_ERROR_CODE.refundExceedsRemaining,
    );
  });

  it('throws, never clamps, when earlier credit already exceeds a component', () => {
    const snapshot = invoice(10000, true);
    rejectsWith(
      () =>
        calculateCreditNoteTax({
          snapshot,
          creditedSoFar: {
            ...ZERO,
            totalAmountPaise: 100,
            taxableAmountPaise: 0,
            cgstPaise: 100,
            totalGstPaise: 100,
          },
          refundAmountPaise: 100,
        }),
      GST_ERROR_CODE.creditExceedsComponent,
    );
  });

  it('rejects an internally inconsistent snapshot', () => {
    const snapshot = { ...invoice(10000, true), totalGstPaise: 1 };
    rejectsWith(
      () =>
        calculateCreditNoteTax({
          snapshot,
          creditedSoFar: ZERO,
          refundAmountPaise: 10,
        }),
      GST_ERROR_CODE.inconsistentSnapshot,
    );
  });
});
