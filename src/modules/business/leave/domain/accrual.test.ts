/**
 * Rule 11 — accrual. ASM-01, ASM-02.
 * Rule 12 — proration. ASM-18, and the policy's own worked example.
 * Rule 13 — caps at credit. ASM-03.
 * Rule 14 — year end. Policy 3.4.
 * Rule 15 — the fixed-day lapse. Policy 3.4, comp off.
 * Rule 16 — encashment. ASM-04.
 */
import { describe, expect, it } from 'vitest';

import {
  applyCap,
  calculateAccrual,
  calculateEncashment,
  calculateProration,
  calculateYearEnd,
  hasLapsed,
  lapseDateFor,
  roundToHalf,
} from '@/modules/business/leave/domain/accrual';
import { aLeaveType, day } from '@/modules/business/leave/domain/rules.fixture';

describe('rule 11 — monthly accrual (ASM-01, ASM-02)', () => {
  const earnedLike = aLeaveType({
    entitlementDays: null,
    entitlementSource: 'ACCRUAL',
    creditMethod: 'MONTHLY_ACCRUAL',
    accrualDivisorByCadre: { TEACHING: 30, NON_TEACHING: 11 },
  });

  it('divides the month’s working days by the teaching divisor', () => {
    expect(calculateAccrual(earnedLike, 'TEACHING', 26).days).toBe(0.9);
  });

  it('and by the non-teaching divisor, which is a different number entirely', () => {
    expect(calculateAccrual(earnedLike, 'NON_TEACHING', 26).days).toBe(2.4);
  });

  it('rounds to one decimal, so the ledger adds up to the balance beside it', () => {
    expect(calculateAccrual(earnedLike, 'TEACHING', 25).days).toBe(0.8);
  });

  it('accrues nothing for a month with no working days', () => {
    expect(calculateAccrual(earnedLike, 'TEACHING', 0).days).toBe(0);
  });

  it('accrues nothing for a type that is not accrued monthly', () => {
    const result = calculateAccrual(aLeaveType(), 'TEACHING', 26);
    expect(result.days).toBe(0);
    expect(result.reason).toContain('not accrued monthly');
  });

  it('says so rather than dividing by nothing where a cadre has no divisor', () => {
    const result = calculateAccrual(earnedLike, 'VISITING', 26);
    expect(result.days).toBe(0);
    expect(result.reason).toContain('VISITING');
  });
});

describe('rule 12 — proration on joining (ASM-18)', () => {
  const casualLike = aLeaveType({
    entitlementDays: 12,
    prorateOnJoining: true,
    prorationMethod: 'MONTHLY_HALF_DAY_GRANULARITY',
  });

  it('reproduces the policy’s own worked example: joining 16 February yields 10.5', () => {
    expect(calculateProration(casualLike, day('2026-02-16'), 2026).days).toBe(10.5);
  });

  it('credits the whole joining month to someone who joined on the 15th', () => {
    expect(calculateProration(casualLike, day('2026-02-15'), 2026).days).toBe(11);
  });

  it('credits half the joining month to someone who joined on the 16th', () => {
    expect(calculateProration(casualLike, day('2026-02-16'), 2026).joiningMonthShare).toBe(0.5);
  });

  it('gives a January joiner the whole entitlement', () => {
    expect(calculateProration(casualLike, day('2026-01-01'), 2026).days).toBe(12);
  });

  it('gives a December joiner half a month and no more', () => {
    expect(calculateProration(casualLike, day('2026-12-20'), 2026).days).toBe(0.5);
  });

  it('gives someone who joined in an earlier year the full entitlement, unprorated', () => {
    const result = calculateProration(casualLike, day('2020-06-01'), 2026);
    expect(result.days).toBe(12);
    expect(result.prorated).toBe(false);
  });

  it('gives someone who has not joined yet nothing', () => {
    expect(calculateProration(casualLike, day('2027-01-01'), 2026).days).toBe(0);
  });

  it('does not prorate a type configured not to', () => {
    const result = calculateProration(aLeaveType({ entitlementDays: 10 }), day('2026-06-16'), 2026);
    expect(result.days).toBe(10);
    expect(result.prorated).toBe(false);
  });

  it('rounds to half-day granularity, which is what the assumption is named for', () => {
    // Ten days over twelve months is not a round number per month.
    const tenDays = aLeaveType({
      entitlementDays: 10,
      prorateOnJoining: true,
      prorationMethod: 'MONTHLY_HALF_DAY_GRANULARITY',
    });
    const result = calculateProration(tenDays, day('2026-02-16'), 2026);
    expect(result.days).toBe(roundToHalf(result.days));
    // 10/12 a month over ten and a half months is 8.75, which sits exactly
    // between two halves and rounds up — in the employee's favour.
    expect(result.days).toBe(9);
  });
});

describe('rule 13 — caps applied at credit (ASM-03)', () => {
  const cappedAt30 = aLeaveType({ maxAccumulation: 30 });

  it('credits in full where there is room', () => {
    expect(applyCap(cappedAt30, 20, 5)).toEqual({ credited: 5, withheld: 0, capped: false });
  });

  it('credits only the room and records the rest as withheld, never credited then lapsed', () => {
    expect(applyCap(cappedAt30, 28, 5)).toEqual({ credited: 2, withheld: 3, capped: true });
  });

  it('credits nothing at all once the cap is reached', () => {
    expect(applyCap(cappedAt30, 30, 5)).toEqual({ credited: 0, withheld: 5, capped: true });
  });

  it('withholds nothing where the type has no cap', () => {
    expect(applyCap(aLeaveType(), 500, 5)).toEqual({ credited: 5, withheld: 0, capped: false });
  });
});

describe('rule 14 — year end (policy 3.4)', () => {
  it('lapses the whole balance for a type that lapses at year end', () => {
    expect(calculateYearEnd(aLeaveType({ lapseOn: 'YEAR_END' }), 7)).toEqual({
      carryForward: 0,
      lapse: 7,
      withheld: 0,
    });
  });

  it('carries forward within the accumulation cap', () => {
    const sickLike = aLeaveType({ lapseOn: 'NEVER', carryForward: true, maxAccumulation: 30 });
    expect(calculateYearEnd(sickLike, 24)).toEqual({ carryForward: 24, lapse: 0, withheld: 0 });
  });

  it('lapses what sits above the cap rather than withholding it — this is a balance, not a credit', () => {
    const earnedLike = aLeaveType({ lapseOn: 'NEVER', carryForward: true, maxAccumulation: 120 });
    expect(calculateYearEnd(earnedLike, 134)).toEqual({ carryForward: 120, lapse: 14, withheld: 0 });
  });

  it('carries everything where a carrying type has no cap', () => {
    const uncapped = aLeaveType({ lapseOn: 'NEVER', carryForward: true, maxAccumulation: null });
    expect(calculateYearEnd(uncapped, 300).carryForward).toBe(300);
  });

  it('does nothing to an empty balance', () => {
    expect(calculateYearEnd(aLeaveType({ lapseOn: 'NEVER', carryForward: true }), 0)).toEqual({
      carryForward: 0,
      lapse: 0,
      withheld: 0,
    });
  });
});

describe('rule 15 — the fixed-day lapse (comp off)', () => {
  const compOffLike = aLeaveType({ lapseOn: 'FIXED_DAYS', lapseAfterDays: 90 });

  it('expires ninety days after it is earned', () => {
    expect(lapseDateFor(compOffLike, day('2026-01-01'))).toEqual(day('2026-04-01'));
  });

  it('is still good on the last day', () => {
    expect(hasLapsed(compOffLike, day('2026-01-01'), day('2026-04-01'))).toBe(false);
  });

  it('and gone the day after', () => {
    expect(hasLapsed(compOffLike, day('2026-01-01'), day('2026-04-02'))).toBe(true);
  });

  it('does not expire a type that lapses some other way', () => {
    expect(lapseDateFor(aLeaveType({ lapseOn: 'YEAR_END' }), day('2026-01-01'))).toBeNull();
    expect(hasLapsed(aLeaveType({ lapseOn: 'NEVER' }), day('2020-01-01'), day('2026-01-01'))).toBe(false);
  });
});

describe('rule 16 — encashment (ASM-04)', () => {
  const earnedLike = aLeaveType({
    encashable: true,
    encashmentMinServiceYears: 10,
    encashableAccruedFrom: day('2025-01-01'),
  });

  const accruals = [
    { accruedOn: day('2024-11-30'), days: 2 },
    { accruedOn: day('2024-12-31'), days: 2 },
    { accruedOn: day('2025-01-31'), days: 2 },
    { accruedOn: day('2025-02-28'), days: 3 },
  ];

  it('counts service from the date of joining, including service before 2025', () => {
    const result = calculateEncashment(
      earnedLike,
      { dateOfJoining: day('2014-01-01'), accruals },
      day('2026-01-01'),
    );
    expect(result.serviceYears).toBe(12);
    expect(result.eligible).toBe(true);
  });

  it('refuses somebody short of the threshold, and says by how much', () => {
    const result = calculateEncashment(
      earnedLike,
      { dateOfJoining: day('2020-01-01'), accruals },
      day('2026-01-01'),
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain('10 years');
  });

  it('encashes only what accrued on or after the cut-off — the 2025 clause governs which days', () => {
    const result = calculateEncashment(
      earnedLike,
      { dateOfJoining: day('2014-01-01'), accruals },
      day('2026-01-01'),
    );
    expect(result.encashableDays).toBe(5);
  });

  it('includes an accrual falling exactly on the cut-off', () => {
    const result = calculateEncashment(
      earnedLike,
      { dateOfJoining: day('2014-01-01'), accruals: [{ accruedOn: day('2025-01-01'), days: 4 }] },
      day('2026-01-01'),
    );
    expect(result.encashableDays).toBe(4);
  });

  it('refuses a type that is not encashable at all', () => {
    const result = calculateEncashment(
      aLeaveType(),
      { dateOfJoining: day('2000-01-01'), accruals },
      day('2026-01-01'),
    );
    expect(result.eligible).toBe(false);
    expect(result.reason).toContain('cannot be encashed');
  });

  it('encashes everything where no cut-off is configured', () => {
    const noCutoff = aLeaveType({ encashable: true, encashmentMinServiceYears: 10 });
    const result = calculateEncashment(
      noCutoff,
      { dateOfJoining: day('2010-01-01'), accruals },
      day('2026-01-01'),
    );
    expect(result.encashableDays).toBe(9);
  });
});
