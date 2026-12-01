import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { amountInWords, AMOUNT_IN_WORDS_WORDING } from './amountInWords.js';

describe('amountInWords (Indian numbering)', () => {
  const cases: Array<[bigint, string]> = [
    [0n, 'Rupees Zero Only'],
    [1n, 'Rupees Zero and Paise One Only'],
    [50n, 'Rupees Zero and Paise Fifty Only'],
    [100n, 'Rupees One Only'],
    [101n, 'Rupees One and Paise One Only'],
    [1900n, 'Rupees Nineteen Only'],
    [2000n, 'Rupees Twenty Only'],
    [2150n, 'Rupees Twenty One and Paise Fifty Only'],
    [10000n, 'Rupees One Hundred Only'],
    [11800n, 'Rupees One Hundred Eighteen Only'],
    [100000n, 'Rupees One Thousand Only'],
    [12050000n, 'Rupees One Lakh Twenty Thousand Five Hundred Only'],
    [
      12050050n,
      'Rupees One Lakh Twenty Thousand Five Hundred and Paise Fifty Only',
    ],
    [
      999999999n,
      'Rupees Ninety Nine Lakh Ninety Nine Thousand Nine Hundred Ninety Nine and Paise Ninety Nine Only',
    ],
    [1000000000n, 'Rupees One Crore Only'],
    [1000000001n, 'Rupees One Crore and Paise One Only'],
    [
      123456789012n,
      'Rupees One Hundred Twenty Three Crore Forty Five Lakh Sixty Seven Thousand Eight Hundred Ninety and Paise Twelve Only',
    ],
    [10000000000n, 'Rupees Ten Crore Only'],
    [1000000000000n, 'Rupees One Thousand Crore Only'],
  ];
  for (const [paise, words] of cases) {
    it(`${paise} paise`, () => assert.equal(amountInWords(paise), words));
  }

  it('is built from the wording constant held for CA review', () => {
    assert.deepEqual(Object.keys(AMOUNT_IN_WORDS_WORDING).sort(), [
      'paiseConnector',
      'rupeesPrefix',
      'suffix',
      'zero',
    ]);
  });

  it('refuses a negative amount', () => {
    assert.throws(() => amountInWords(-1n));
  });
});
