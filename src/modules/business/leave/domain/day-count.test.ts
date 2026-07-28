/**
 * Rule 2 — day counting. Policy 3.4; PRD Phase 9 rule 2.
 *
 * "This difference between CL and EL is the single most important behaviour to
 * get right." The acceptance criterion is two employees taking identical dates,
 * one as casual leave and one as earned, charged differently because a holiday
 * falls inside.
 *
 * Rule 3 — half days. ASM-17.
 */
import { describe, expect, it } from 'vitest';

import { calculateLeaveDays, type ClassifiedDay } from '@/modules/business/leave/domain/day-count';
import { day } from '@/modules/business/leave/domain/rules.fixture';

/** Monday to Friday with a festival on the Wednesday. */
const weekWithAHoliday: ClassifiedDay[] = [
  { date: day('2026-03-02'), kind: 'FULL' },
  { date: day('2026-03-03'), kind: 'FULL' },
  { date: day('2026-03-04'), kind: 'HOLIDAY', holidayName: 'Holi' },
  { date: day('2026-03-05'), kind: 'FULL' },
  { date: day('2026-03-06'), kind: 'FULL' },
];

describe('rule 2 — counting intervening holidays (policy 3.4)', () => {
  it('excludes a holiday inside the range where the type does not count them', () => {
    const result = calculateLeaveDays({ countsInterveningHolidays: false, allowsHalfDay: false }, weekWithAHoliday);
    expect(result.chargeableDays).toBe(4);
    expect(result.calendarDays).toBe(5);
  });

  it('counts every calendar day where the type does', () => {
    const result = calculateLeaveDays({ countsInterveningHolidays: true, allowsHalfDay: false }, weekWithAHoliday);
    expect(result.chargeableDays).toBe(5);
  });

  it('is the acceptance criterion: the same dates cost different amounts under the two types', () => {
    const notCounting = calculateLeaveDays(
      { countsInterveningHolidays: false, allowsHalfDay: false },
      weekWithAHoliday,
    );
    const counting = calculateLeaveDays(
      { countsInterveningHolidays: true, allowsHalfDay: false },
      weekWithAHoliday,
    );
    expect(counting.chargeableDays - notCounting.chargeableDays).toBe(1);
  });

  it('names the excluded holidays, because the applicant is shown which days were free', () => {
    const result = calculateLeaveDays({ countsInterveningHolidays: false, allowsHalfDay: false }, weekWithAHoliday);
    expect(result.excludedHolidays).toEqual([{ date: day('2026-03-04'), name: 'Holi' }]);
  });

  it('excludes weekly offs too, for a type that does not count holidays', () => {
    const acrossASunday: ClassifiedDay[] = [
      { date: day('2026-03-07'), kind: 'FULL' },
      { date: day('2026-03-08'), kind: 'WEEKLY_OFF' },
      { date: day('2026-03-09'), kind: 'FULL' },
    ];
    const result = calculateLeaveDays({ countsInterveningHolidays: false, allowsHalfDay: false }, acrossASunday);
    expect(result.chargeableDays).toBe(2);
    expect(result.excludedWeeklyOffs).toBe(1);
  });

  it('charges a weekly off inside the range for a type that counts every day', () => {
    const acrossASunday: ClassifiedDay[] = [
      { date: day('2026-03-07'), kind: 'FULL' },
      { date: day('2026-03-08'), kind: 'WEEKLY_OFF' },
      { date: day('2026-03-09'), kind: 'FULL' },
    ];
    const result = calculateLeaveDays({ countsInterveningHolidays: true, allowsHalfDay: false }, acrossASunday);
    expect(result.chargeableDays).toBe(3);
  });

  it('charges a short working day at half, for a type that counts working days (ASM-02)', () => {
    const withAShortSaturday: ClassifiedDay[] = [
      { date: day('2026-03-06'), kind: 'FULL' },
      { date: day('2026-03-07'), kind: 'HALF' },
    ];
    const result = calculateLeaveDays(
      { countsInterveningHolidays: false, allowsHalfDay: false },
      withAShortSaturday,
    );
    expect(result.chargeableDays).toBe(1.5);
  });

  it('records the per-day breakdown, which is what makes the count auditable', () => {
    const result = calculateLeaveDays({ countsInterveningHolidays: false, allowsHalfDay: false }, weekWithAHoliday);
    expect(result.days.map((detail) => detail.dayType)).toEqual([
      'FULL',
      'FULL',
      'HOLIDAY_EXCLUDED',
      'FULL',
      'FULL',
    ]);
  });

  it('charges nothing for a range that is entirely holiday', () => {
    const result = calculateLeaveDays({ countsInterveningHolidays: false, allowsHalfDay: false }, [
      { date: day('2026-03-04'), kind: 'HOLIDAY', holidayName: 'Holi' },
    ]);
    expect(result.chargeableDays).toBe(0);
  });
});

describe('rule 3 — half days (ASM-17)', () => {
  const oneWorkingDay: ClassifiedDay[] = [{ date: day('2026-03-02'), kind: 'FULL' }];

  it('deducts half a day where the type permits one', () => {
    const result = calculateLeaveDays(
      { countsInterveningHolidays: false, allowsHalfDay: true },
      oneWorkingDay,
      { isHalfDay: true, session: 'FIRST' },
    );
    expect(result.chargeableDays).toBe(0.5);
    expect(result.halfDayRefused).toBe(false);
  });

  it('refuses a half day where the type does not permit one', () => {
    const result = calculateLeaveDays(
      { countsInterveningHolidays: false, allowsHalfDay: false },
      oneWorkingDay,
      { isHalfDay: true },
    );
    expect(result.halfDayRefused).toBe(true);
    expect(result.chargeableDays).toBe(1);
  });

  it('refuses a half day spread over more than one chargeable day', () => {
    const result = calculateLeaveDays(
      { countsInterveningHolidays: false, allowsHalfDay: true },
      weekWithAHoliday,
      { isHalfDay: true },
    );
    expect(result.halfDayRefused).toBe(true);
    expect(result.chargeableDays).toBe(4);
  });

  it('allows a half day on the single working day of a range padded with holidays', () => {
    const result = calculateLeaveDays(
      { countsInterveningHolidays: false, allowsHalfDay: true },
      [
        { date: day('2026-03-08'), kind: 'WEEKLY_OFF' },
        { date: day('2026-03-09'), kind: 'FULL' },
      ],
      { isHalfDay: true, session: 'SECOND' },
    );
    expect(result.chargeableDays).toBe(0.5);
  });
});
