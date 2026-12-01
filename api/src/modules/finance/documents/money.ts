import { DOCUMENT_ERROR, DocumentError } from './documentError.js';

// Every amount on a document is whole paise held as a BigInt, read from the
// BIGINT and INTEGER columns of the stored records. There is no floating
// point anywhere between the database and the page, and ONE formatter
// (formatRupees) prints money.

const DIGITS = /^\d+$/;

export const toPaise = (value: unknown, field: string): bigint => {
  let paise: bigint | null = null;
  if (typeof value === 'bigint') {
    paise = value;
  } else if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) paise = BigInt(value);
  } else if (typeof value === 'string' && DIGITS.test(value)) {
    paise = BigInt(value);
  }
  if (paise === null || paise < 0n) {
    throw new DocumentError(
      DOCUMENT_ERROR.invalidAmount,
      `${field} is not a non-negative whole number of paise`,
      { field },
    );
  }
  return paise;
};

// Indian grouping: the last three digits, then pairs (12,34,567)
const groupIndian = (digits: string): string => {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  const pairs: string[] = [];
  for (let end = head.length; end > 0; end -= 2) {
    pairs.unshift(head.slice(Math.max(0, end - 2), end));
  }
  return `${pairs.join(',')},${tail}`;
};

export const RUPEE_SIGN = '₹';

export const formatRupees = (paise: bigint): string => {
  if (paise < 0n) {
    throw new DocumentError(
      DOCUMENT_ERROR.invalidAmount,
      'A negative amount cannot be formatted',
    );
  }
  const rupees = paise / 100n;
  const remainder = paise % 100n;
  return `${RUPEE_SIGN}${groupIndian(rupees.toString())}.${remainder
    .toString()
    .padStart(2, '0')}`;
};

// 1800 -> "18%", 250 -> "2.5%", 5 -> "0.05%"
export const formatBasisPoints = (basisPoints: number): string => {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = String(basisPoints % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''}%`;
};
