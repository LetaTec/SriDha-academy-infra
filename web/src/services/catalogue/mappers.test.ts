import { BATCH_AVAILABILITY } from '@constants/catalogue';
import { fullBatch, openBatch } from '@/test/catalogueFixture';

import { getBatchStatusColor, getBatchStatusLabel } from './mappers';

describe('batch availability display', () => {
  it('marks batches with 50 or fewer seats as almost full in red', () => {
    const almostFull = { ...openBatch, seatsRemaining: 50 };

    expect(getBatchStatusLabel(almostFull)).toBe('Almost full');
    expect(getBatchStatusColor(almostFull)).toBe('negative');
  });

  it('keeps batches with more than 50 seats open', () => {
    const open = { ...openBatch, seatsRemaining: 51 };

    expect(getBatchStatusLabel(open)).toBe('Open for enrolment');
    expect(getBatchStatusColor(open)).toBe('positive');
  });

  it('does not mark full or unlimited batches as almost full', () => {
    const unlimited = {
      ...openBatch,
      capacity: null,
      seatsRemaining: null,
    };

    expect(getBatchStatusLabel(fullBatch)).toBe('Batch full');
    expect(getBatchStatusLabel(unlimited)).toBe('Open for enrolment');
    expect(
      getBatchStatusLabel({
        ...openBatch,
        availability: BATCH_AVAILABILITY.CLOSED,
      }),
    ).toBe('Registration over');
  });
});
