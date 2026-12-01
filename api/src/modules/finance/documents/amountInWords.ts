import { DOCUMENT_ERROR, DocumentError } from './documentError.js';

// The wording of "amount in words", held in one place for CA review: the
// statute does not prescribe it. Shape: "<rupeesPrefix> <words> [<paiseConnector>
// <words>] <suffix>", for example
// "Rupees One Lakh Twenty Thousand Five Hundred and Paise Fifty Only".
export const AMOUNT_IN_WORDS_WORDING = {
  rupeesPrefix: 'Rupees',
  paiseConnector: 'and Paise',
  suffix: 'Only',
  zero: 'Zero',
} as const;

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

// 1 to 999
const belowThousand = (n: number): string => {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds > 0) parts.push(`${ONES[hundreds]} Hundred`);
  if (rest > 0) {
    parts.push(
      rest < 20
        ? ONES[rest]
        : `${TENS[Math.floor(rest / 10)]} ${ONES[rest % 10]}`.trim(),
    );
  }
  return parts.join(' ');
};

// A whole number in Indian units: Crore (10^7), Lakh (10^5), Thousand,
// Hundred. Above 99 Crore the crore count is itself spelled out
// ("One Thousand Crore"), as Indian invoices do.
const wholeNumberInWords = (value: bigint): string => {
  if (value === 0n) return AMOUNT_IN_WORDS_WORDING.zero;
  const parts: string[] = [];
  const crore = value / 10_000_000n;
  let rest = Number(value % 10_000_000n);
  if (crore > 0n) parts.push(`${wholeNumberInWords(crore)} Crore`);
  const lakh = Math.floor(rest / 100_000);
  rest %= 100_000;
  if (lakh > 0) parts.push(`${belowThousand(lakh)} Lakh`);
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  if (thousand > 0) parts.push(`${belowThousand(thousand)} Thousand`);
  if (rest > 0) parts.push(belowThousand(rest));
  return parts.join(' ');
};

export const amountInWords = (paise: bigint): string => {
  if (paise < 0n) {
    throw new DocumentError(
      DOCUMENT_ERROR.invalidAmount,
      'A negative amount has no words',
    );
  }
  const rupees = paise / 100n;
  const remainder = Number(paise % 100n);
  const words = [
    AMOUNT_IN_WORDS_WORDING.rupeesPrefix,
    wholeNumberInWords(rupees),
  ];
  if (remainder > 0) {
    words.push(
      AMOUNT_IN_WORDS_WORDING.paiseConnector,
      wholeNumberInWords(BigInt(remainder)),
    );
  }
  words.push(AMOUNT_IN_WORDS_WORDING.suffix);
  return words.join(' ');
};
