import { describe, expect, it } from 'vitest';

import {
  closePeriodBefore,
  createFindAsOf,
  isInEffect,
  isInvertedPeriod,
  periodsOverlap,
  resolveAllAsOf,
  resolveAsOf,
  toCalendarDay,
  validateCandidateFits,
  validateNoOverlap,
  type EffectiveDated,
} from '@/lib/effective-dating';
import { ERROR_CODES } from '@/lib/result';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

interface Assignment extends EffectiveDated {
  readonly department: string;
}

const HISTORY: Assignment[] = [
  { department: 'Management', effectiveFrom: day('2023-01-01'), effectiveTo: day('2024-06-30') },
  { department: 'Commerce', effectiveFrom: day('2024-07-01'), effectiveTo: day('2025-12-31') },
  { department: 'Economics', effectiveFrom: day('2026-01-01'), effectiveTo: null },
];

describe('toCalendarDay', () => {
  it('reduces a timestamp to its calendar day at utc midnight', () => {
    expect(toCalendarDay(new Date('2026-03-15T18:45:00.000Z')).toISOString()).toBe('2026-03-15T00:00:00.000Z');
  });
});

describe('isInEffect', () => {
  it('includes both endpoints', () => {
    const period = { effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-01-31') };
    expect(isInEffect(period, day('2026-01-01'))).toBe(true);
    expect(isInEffect(period, day('2026-01-31'))).toBe(true);
    expect(isInEffect(period, day('2025-12-31'))).toBe(false);
    expect(isInEffect(period, day('2026-02-01'))).toBe(false);
  });

  it('treats a null effectiveTo as currently in effect', () => {
    const period = { effectiveFrom: day('2026-01-01'), effectiveTo: null };
    expect(isInEffect(period, day('2099-01-01'))).toBe(true);
  });

  it('ignores the time of day, so a period does not appear to start mid-afternoon', () => {
    const period = { effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-01-31') };
    expect(isInEffect(period, new Date('2026-01-31T23:59:59.000Z'))).toBe(true);
  });
});

describe('resolveAsOf', () => {
  it('returns the row in effect on a past date, not the current one', () => {
    expect(resolveAsOf(HISTORY, day('2024-03-01'))?.department).toBe('Management');
    expect(resolveAsOf(HISTORY, day('2025-01-01'))?.department).toBe('Commerce');
    expect(resolveAsOf(HISTORY, day('2026-06-01'))?.department).toBe('Economics');
  });

  it('returns null before any period begins', () => {
    expect(resolveAsOf(HISTORY, day('2022-12-31'))).toBeNull();
  });

  it('prefers the latest effectiveFrom when rows overlap, so a read is never arbitrary', () => {
    const overlapping: Assignment[] = [
      { department: 'Old', effectiveFrom: day('2026-01-01'), effectiveTo: null },
      { department: 'New', effectiveFrom: day('2026-03-01'), effectiveTo: null },
    ];
    expect(resolveAsOf(overlapping, day('2026-04-01'))?.department).toBe('New');
  });
});

describe('resolveAllAsOf', () => {
  it('returns every concurrent row, oldest period first', () => {
    const concurrent: Assignment[] = [
      { department: 'Additional charge', effectiveFrom: day('2026-02-01'), effectiveTo: null },
      { department: 'Primary', effectiveFrom: day('2026-01-01'), effectiveTo: null },
    ];
    expect(resolveAllAsOf(concurrent, day('2026-03-01')).map((row) => row.department)).toEqual([
      'Primary',
      'Additional charge',
    ]);
  });
});

describe('periodsOverlap', () => {
  it('detects a single shared day', () => {
    expect(
      periodsOverlap(
        { effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-01-31') },
        { effectiveFrom: day('2026-01-31'), effectiveTo: day('2026-02-28') },
      ),
    ).toBe(true);
  });

  it('accepts adjacent periods', () => {
    expect(
      periodsOverlap(
        { effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-01-31') },
        { effectiveFrom: day('2026-02-01'), effectiveTo: null },
      ),
    ).toBe(false);
  });

  it('treats an open period as extending forever', () => {
    expect(
      periodsOverlap(
        { effectiveFrom: day('2026-01-01'), effectiveTo: null },
        { effectiveFrom: day('2099-01-01'), effectiveTo: null },
      ),
    ).toBe(true);
  });
});

describe('validateNoOverlap', () => {
  it('accepts a clean history', () => {
    expect(validateNoOverlap(HISTORY).ok).toBe(true);
  });

  it('rejects overlapping periods for the same subject', () => {
    const result = validateNoOverlap([
      { effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-06-30') },
      { effectiveFrom: day('2026-06-01'), effectiveTo: null },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_OVERLAP);
  });

  it('rejects a period that ends before it begins', () => {
    const result = validateNoOverlap([{ effectiveFrom: day('2026-06-01'), effectiveTo: day('2026-01-01') }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_INVALID);
  });
});

describe('validateCandidateFits', () => {
  it('rejects a new assignment that overlaps an open one', () => {
    const result = validateCandidateFits(
      [{ effectiveFrom: day('2026-01-01'), effectiveTo: null }],
      { effectiveFrom: day('2026-04-01'), effectiveTo: null },
    );
    expect(result.ok).toBe(false);
  });

  it('accepts a new assignment starting the day after the previous one closes', () => {
    const result = validateCandidateFits(
      [{ effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-03-31') }],
      { effectiveFrom: day('2026-04-01'), effectiveTo: null },
    );
    expect(result.ok).toBe(true);
  });
});

describe('isInvertedPeriod', () => {
  it('is false for an open period', () => {
    expect(isInvertedPeriod({ effectiveFrom: day('2026-01-01'), effectiveTo: null })).toBe(false);
  });
});

describe('closePeriodBefore', () => {
  it('closes the old period on the day before the new one starts', () => {
    expect(closePeriodBefore(day('2026-04-01')).effectiveTo.toISOString()).toBe('2026-03-31T00:00:00.000Z');
  });

  it('handles a month boundary in a leap year', () => {
    expect(closePeriodBefore(day('2028-03-01')).effectiveTo.toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });
});

describe('createFindAsOf', () => {
  it('resolves the historical row for a subject', async () => {
    const findAsOf = createFindAsOf(async (_subjectId: string) => HISTORY);
    const result = await findAsOf('affiliation-1', day('2024-03-01'));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.department).toBe('Management');
  });

  it('returns NO_EFFECTIVE_RECORD rather than null when nothing is in effect', async () => {
    const findAsOf = createFindAsOf(async (_subjectId: string) => HISTORY);
    const result = await findAsOf('affiliation-1', day('2000-01-01'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.NO_EFFECTIVE_RECORD);
  });
});
