import { describe, expect, it } from 'vitest';

import { sortBatchesByStart } from '@services/catalogue';
import { fullBatch, openBatch } from '@/test/catalogueFixture';

import { formatBatchCapacity, formatBatchEnrolment } from './batchDetails';

describe('formatBatchEnrolment', () => {
  it('says when registration closes (the start), not how many seats are free', () => {
    expect(formatBatchEnrolment({ ...openBatch, seatsRemaining: 86 })).toBe(
      'Registration closes on 1 Nov, 10:00 am IST',
    );
    expect(
      formatBatchEnrolment({
        ...openBatch,
        startTime: null,
        seatsRemaining: 86,
      }),
    ).toBe('Registration closes on 1 Nov');
  });

  it('says "Almost full" once 50 seats or fewer remain, never the number', () => {
    expect(formatBatchEnrolment({ ...openBatch, seatsRemaining: 50 })).toBe(
      'Almost full',
    );
    expect(formatBatchEnrolment({ ...openBatch, seatsRemaining: 1 })).toBe(
      'Almost full',
    );
  });

  it('says a batch with no seats left is full', () => {
    expect(formatBatchEnrolment(fullBatch)).toBe('Batch full');
  });

  it('shows nothing while the start date is to be announced', () => {
    expect(
      formatBatchEnrolment({
        ...openBatch,
        startDate: null,
        seatsRemaining: 90,
      }),
    ).toBeNull();
  });
});

describe('formatBatchCapacity', () => {
  it('states the batch size', () => {
    expect(formatBatchCapacity([openBatch, fullBatch])).toBe(
      'Max 100 students per batch',
    );
    expect(formatBatchCapacity([{ ...openBatch, capacity: null }])).toBeNull();
  });
});

describe('sortBatchesByStart', () => {
  it('lists batches soonest first, undated last', () => {
    const undated = { ...openBatch, id: 'undated', startDate: null };
    expect(
      sortBatchesByStart([undated, fullBatch, openBatch]).map(b => b.id),
    ).toEqual([openBatch.id, fullBatch.id, 'undated']);
  });
});
