/**
 * Credit note tax for a refund of an issued invoice.
 *
 * Rounding policy PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING, all in
 * BigInt paise, no floating point:
 *
 * 1. A refund R is credited against an invoice of total T whose GST is G.
 *    With C the amount credited by earlier credit notes, the GST credited
 *    to date after this note is  Gt = roundHalfUp((C + R) * G / T)  (the
 *    GST in the amount credited to date, rounded once, not per refund), so
 *    rounding never accumulates: this note carries Gt minus the GST of the
 *    earlier notes.
 * 2. Gt is shared between the GST components in proportion to the invoice's
 *    own CGST, SGST and IGST (largest remainder, ties to CGST, then SGST,
 *    then IGST), so for equal CGST and SGST they differ by at most one
 *    paisa and an odd paisa sits with CGST until the next credit evens it.
 * 3. The taxable value of the note is R minus its GST, so taxable + GST =
 *    R, the amount refunded, always.
 * 4. The credit that brings the total to T is the exact remainder of every
 *    component (Gt = G), so all notes of an invoice add up to it exactly.
 *
 * Why not "round R * component / T for each refund" on its own: many small
 * refunds each round up, so the credited GST can pass the invoice's GST
 * before the invoice is fully credited (29 refunds of 4 paise on a 1.18
 * invoice credit 29 paise of an 18 paise IGST). Rounding the running total
 * once cannot do that, and a single refund of an untouched invoice gets the
 * same share either way.
 *
 * Nothing is clamped: if the arithmetic would credit more than an invoice
 * component still has, or leave a negative taxable value, it throws so the
 * problem is visible instead of being absorbed.
 */

import { roundHalfUp } from './gst.rounding.js';
import { GST_ERROR_CODE, GstCalculationError } from './gst.types.js';

export const CREDIT_NOTE_ROUNDING_POLICY =
  'PROPORTIONAL_COMPONENT_HALF_UP_TAXABLE_BALANCING';

export type CreditNoteAmounts = {
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalGstPaise: number;
  totalAmountPaise: number;
};

export type CreditNoteTaxInput = {
  // The invoice's tax snapshot amounts
  snapshot: CreditNoteAmounts;
  // The sum of the invoice's earlier credit notes (zeros for the first)
  creditedSoFar: CreditNoteAmounts;
  refundAmountPaise: number;
};

const AMOUNT_KEYS = [
  'taxableAmountPaise',
  'cgstPaise',
  'sgstPaise',
  'igstPaise',
  'totalGstPaise',
  'totalAmountPaise',
] as const;

const fail = (
  code: (typeof GST_ERROR_CODE)[keyof typeof GST_ERROR_CODE],
  message: string,
  details?: Record<string, unknown>,
): never => {
  throw new GstCalculationError(code, message, details);
};

const assertAmounts = (name: string, amounts: CreditNoteAmounts) => {
  for (const key of AMOUNT_KEYS) {
    const value = amounts[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      fail(
        GST_ERROR_CODE.inconsistentSnapshot,
        `${name}.${key} must be a non-negative safe integer`,
        { [key]: value },
      );
    }
  }
  if (
    amounts.cgstPaise + amounts.sgstPaise + amounts.igstPaise !==
      amounts.totalGstPaise ||
    amounts.taxableAmountPaise + amounts.totalGstPaise !==
      amounts.totalAmountPaise
  ) {
    fail(
      GST_ERROR_CODE.inconsistentSnapshot,
      `${name} components do not add up to its totals`,
      { ...amounts },
    );
  }
};

// Shares `total` between components in proportion to `weights` (largest
// remainder; ties go to the earlier component), never more than a weight
const shareProportionally = (total: bigint, weights: bigint[]): bigint[] => {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0n);
  if (weightSum === 0n) return weights.map(() => 0n);
  const shares = weights.map(weight => (total * weight) / weightSum);
  const remainders = weights.map(weight => (total * weight) % weightSum);
  let leftover = total - shares.reduce((sum, share) => sum + share, 0n);
  const order = weights
    .map((_, index) => index)
    .sort((a, b) =>
      remainders[a] === remainders[b]
        ? a - b
        : remainders[a] > remainders[b]
          ? -1
          : 1,
    );
  for (const index of order) {
    if (leftover === 0n) break;
    shares[index] += 1n;
    leftover -= 1n;
  }
  return shares;
};

export const calculateCreditNoteTax = (
  input: CreditNoteTaxInput,
): CreditNoteAmounts => {
  const { snapshot, creditedSoFar, refundAmountPaise } = input;
  assertAmounts('snapshot', snapshot);
  assertAmounts('creditedSoFar', creditedSoFar);

  if (!Number.isSafeInteger(refundAmountPaise) || refundAmountPaise <= 0) {
    fail(
      GST_ERROR_CODE.invalidRefundAmount,
      'A refund must be a positive whole number of paise',
      { refundAmountPaise },
    );
  }

  const total = BigInt(snapshot.totalAmountPaise);
  const credited = BigInt(creditedSoFar.totalAmountPaise);
  const refund = BigInt(refundAmountPaise);
  if (credited + refund > total) {
    fail(
      GST_ERROR_CODE.refundExceedsRemaining,
      'The refund is more than the invoice amount not yet credited',
      {
        refundAmountPaise,
        remainingPaise:
          snapshot.totalAmountPaise - creditedSoFar.totalAmountPaise,
      },
    );
  }

  const gst = BigInt(snapshot.totalGstPaise);
  const cumulativeGst = roundHalfUp((credited + refund) * gst, total);
  const cumulative = shareProportionally(cumulativeGst, [
    BigInt(snapshot.cgstPaise),
    BigInt(snapshot.sgstPaise),
    BigInt(snapshot.igstPaise),
  ]);

  const cgst = cumulative[0] - BigInt(creditedSoFar.cgstPaise);
  const sgst = cumulative[1] - BigInt(creditedSoFar.sgstPaise);
  const igst = cumulative[2] - BigInt(creditedSoFar.igstPaise);
  const totalGst = cgst + sgst + igst;
  const taxable = refund - totalGst;

  const remaining = {
    cgst: BigInt(snapshot.cgstPaise - creditedSoFar.cgstPaise),
    sgst: BigInt(snapshot.sgstPaise - creditedSoFar.sgstPaise),
    igst: BigInt(snapshot.igstPaise - creditedSoFar.igstPaise),
    taxable: BigInt(
      snapshot.taxableAmountPaise - creditedSoFar.taxableAmountPaise,
    ),
  };
  if (
    cgst < 0n ||
    sgst < 0n ||
    igst < 0n ||
    taxable < 0n ||
    cgst > remaining.cgst ||
    sgst > remaining.sgst ||
    igst > remaining.igst ||
    taxable > remaining.taxable
  ) {
    fail(
      GST_ERROR_CODE.creditExceedsComponent,
      'The credit note would credit more than the invoice has left in a tax component',
      {
        cgstPaise: Number(cgst),
        sgstPaise: Number(sgst),
        igstPaise: Number(igst),
        taxableAmountPaise: Number(taxable),
        remainingCgstPaise: Number(remaining.cgst),
        remainingSgstPaise: Number(remaining.sgst),
        remainingIgstPaise: Number(remaining.igst),
        remainingTaxablePaise: Number(remaining.taxable),
      },
    );
  }

  return {
    taxableAmountPaise: Number(taxable),
    cgstPaise: Number(cgst),
    sgstPaise: Number(sgst),
    igstPaise: Number(igst),
    totalGstPaise: Number(totalGst),
    totalAmountPaise: refundAmountPaise,
  };
};
