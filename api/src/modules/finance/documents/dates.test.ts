import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatIstDate, formatIstDateTime } from './dates.js';

describe('IST date formatting', () => {
  it('shows India time, not UTC', () => {
    assert.equal(formatIstDate('2026-11-20T05:00:00.000Z'), '20 November 2026');
    assert.equal(
      formatIstDateTime('2026-11-20T05:00:00.000Z'),
      '20 November 2026, 10:30 IST',
    );
  });
  it('rolls over midnight IST (18:30 UTC is the next day)', () => {
    assert.equal(formatIstDate('2027-03-31T18:35:00.000Z'), '1 April 2027');
    assert.equal(
      formatIstDateTime('2027-03-31T18:29:00.000Z'),
      '31 March 2027, 23:59 IST',
    );
  });
  it('refuses a non-timestamp', () => {
    assert.throws(() => formatIstDate('nope'));
  });
});
