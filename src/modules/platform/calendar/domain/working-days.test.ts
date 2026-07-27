import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKING_PATTERN,
  classifyDay,
  countCalendarDays,
  dayOfWeek,
  describeRange,
  eachDay,
  indexHolidays,
  isInVacationWindow,
  monthBounds,
  patternWeight,
  ruleFor,
  weekOfMonth,
  yearBounds,
  type HolidayEntry,
  type WorkingPatternRule,
} from '@/modules/platform/calendar/domain/working-days';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const holiday = (iso: string, name: string, isOptional = false): HolidayEntry => ({
  date: day(iso),
  name,
  type: 'FESTIVAL',
  isOptional,
});

describe('weekOfMonth', () => {
  it('reports which occurrence of its weekday a date is', () => {
    // 2026-01-03 is the 1st Saturday, the 10th the 2nd, the 24th the 4th.
    expect(weekOfMonth(day('2026-01-03'))).toBe(1);
    expect(weekOfMonth(day('2026-01-10'))).toBe(2);
    expect(weekOfMonth(day('2026-01-17'))).toBe(3);
    expect(weekOfMonth(day('2026-01-24'))).toBe(4);
    expect(weekOfMonth(day('2026-01-31'))).toBe(5);
  });

  it('depends on the day of the month, not on where the week starts', () => {
    expect(weekOfMonth(day('2026-01-07'))).toBe(1);
    expect(weekOfMonth(day('2026-01-08'))).toBe(2);
  });
});

describe('dayOfWeek', () => {
  it('matches getUTCDay, with Sunday as 0', () => {
    expect(dayOfWeek(day('2026-01-04'))).toBe(0);
    expect(dayOfWeek(day('2026-01-05'))).toBe(1);
    expect(dayOfWeek(day('2026-01-10'))).toBe(6);
  });
});

describe('ruleFor', () => {
  it('prefers a rule naming the occurrence over the general weekday rule', () => {
    const rule = ruleFor(DEFAULT_WORKING_PATTERN, day('2026-01-10'));
    expect(rule?.weekOfMonth).toBe(2);
    expect(rule?.isWorking).toBe(false);
  });

  it('falls back to the general rule on other occurrences', () => {
    const rule = ruleFor(DEFAULT_WORKING_PATTERN, day('2026-01-17'));
    expect(rule?.weekOfMonth).toBeNull();
    expect(rule?.isWorking).toBe(true);
  });
});

describe('patternWeight — ASM-02: Mon–Sat working, Sunday off, 2nd and 4th Saturday off', () => {
  it('treats Monday to Friday as full working days', () => {
    for (const iso of ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09']) {
      expect(patternWeight(DEFAULT_WORKING_PATTERN, day(iso))).toBe(1);
    }
  });

  it('treats Sunday as a weekly off', () => {
    expect(patternWeight(DEFAULT_WORKING_PATTERN, day('2026-01-04'))).toBe(0);
  });

  it('works the 1st, 3rd and 5th Saturday', () => {
    expect(patternWeight(DEFAULT_WORKING_PATTERN, day('2026-01-03'))).toBe(1);
    expect(patternWeight(DEFAULT_WORKING_PATTERN, day('2026-01-17'))).toBe(1);
    expect(patternWeight(DEFAULT_WORKING_PATTERN, day('2026-01-31'))).toBe(1);
  });

  it('does not work the 2nd and 4th Saturday', () => {
    expect(patternWeight(DEFAULT_WORKING_PATTERN, day('2026-01-10'))).toBe(0);
    expect(patternWeight(DEFAULT_WORKING_PATTERN, day('2026-01-24'))).toBe(0);
  });

  it('treats a weekday with no rule at all as working', () => {
    // An unconfigured calendar should look unready, not silently report a year
    // of weekly offs.
    expect(patternWeight([], day('2026-01-05'))).toBe(1);
  });

  it('supports a half working day', () => {
    const halfSaturday: WorkingPatternRule[] = [
      { dayOfWeek: 6, isWorking: true, isHalfDay: true, weekOfMonth: null },
    ];
    expect(patternWeight(halfSaturday, day('2026-01-03'))).toBe(0.5);
  });
});

describe('classifyDay', () => {
  const holidays = indexHolidays([holiday('2026-01-26', 'Republic Day')]);

  it('reports a holiday on a working day as a holiday', () => {
    const result = classifyDay(day('2026-01-26'), DEFAULT_WORKING_PATTERN, holidays);
    expect(result.kind).toBe('HOLIDAY');
    expect(result.weight).toBe(0);
    expect(result.holidayName).toBe('Republic Day');
  });

  it('reports a holiday falling on a weekly off as a weekly off, not twice', () => {
    // Counting it as a holiday would inflate the list shown to an employee
    // applying for leave over it.
    const onSunday = indexHolidays([holiday('2026-01-04', 'Some Festival')]);
    expect(classifyDay(day('2026-01-04'), DEFAULT_WORKING_PATTERN, onSunday).kind).toBe('WEEKLY_OFF');
  });

  it('does not treat an optional holiday as a closure', () => {
    // A restricted holiday is an entitlement the employee may spend, not a day
    // the university is shut.
    const optional = indexHolidays([holiday('2026-01-20', 'Restricted Holiday', true)]);
    const result = classifyDay(day('2026-01-20'), DEFAULT_WORKING_PATTERN, optional);
    expect(result.kind).toBe('FULL');
    expect(result.weight).toBe(1);
  });
});

describe('countCalendarDays', () => {
  it('includes both endpoints', () => {
    expect(countCalendarDays(day('2026-01-01'), day('2026-01-01'))).toBe(1);
    expect(countCalendarDays(day('2026-01-01'), day('2026-01-07'))).toBe(7);
  });

  it('spans a month boundary', () => {
    expect(countCalendarDays(day('2026-01-28'), day('2026-02-03'))).toBe(7);
  });

  it('handles a leap day', () => {
    expect(countCalendarDays(day('2028-02-27'), day('2028-03-01'))).toBe(4);
  });

  it('returns zero for an inverted range', () => {
    expect(countCalendarDays(day('2026-02-01'), day('2026-01-01'))).toBe(0);
  });
});

describe('eachDay', () => {
  it('enumerates the range inclusively', () => {
    expect(eachDay(day('2026-01-01'), day('2026-01-03'))).toHaveLength(3);
  });

  it('returns nothing for an inverted range', () => {
    expect(eachDay(day('2026-01-03'), day('2026-01-01'))).toEqual([]);
  });

  it('crosses a daylight-saving-free month boundary without drifting', () => {
    const days = eachDay(day('2026-03-30'), day('2026-04-02'));
    expect(days.map((d) => d.toISOString().slice(0, 10))).toEqual([
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
      '2026-04-02',
    ]);
  });
});

describe('describeRange — the acceptance criterion for this phase', () => {
  it('excludes Sundays and 2nd/4th Saturdays across a month boundary', () => {
    // 2026-01-19 (Mon) to 2026-02-08 (Sun): 21 calendar days.
    // Sundays: Jan 25, Feb 1, Feb 8 → 3.
    // 4th Saturday Jan 24, 2nd Saturday Feb 14 is outside; Feb 7 is the 1st.
    // Working Saturdays inside: Jan 31 (5th), Feb 7 (1st).
    const result = describeRange(day('2026-01-19'), day('2026-02-08'), DEFAULT_WORKING_PATTERN, []);

    expect(result.calendarDays).toBe(21);
    expect(result.weeklyOffs).toBe(4);
    expect(result.workingDays).toBe(17);
  });

  it('counts a full January correctly', () => {
    // January 2026: 31 days. Sundays 4, 11, 18, 25 → 4.
    // 2nd Saturday 10th, 4th Saturday 24th → 2. Total off 6, working 25.
    const result = describeRange(day('2026-01-01'), day('2026-01-31'), DEFAULT_WORKING_PATTERN, []);
    expect(result.calendarDays).toBe(31);
    expect(result.weeklyOffs).toBe(6);
    expect(result.workingDays).toBe(25);
  });

  it('names the holidays inside a leave period', () => {
    const result = describeRange(day('2026-01-24'), day('2026-01-28'), DEFAULT_WORKING_PATTERN, [
      holiday('2026-01-26', 'Republic Day'),
    ]);

    expect(result.holidays).toHaveLength(1);
    expect(result.holidays[0]?.name).toBe('Republic Day');
    // Jan 24 is the 4th Saturday (off), 25 Sunday (off), 26 Republic Day,
    // leaving the 27th and 28th.
    expect(result.workingDays).toBe(2);
  });

  it('counts half days as one half', () => {
    const halfSaturday: WorkingPatternRule[] = [
      ...DEFAULT_WORKING_PATTERN.filter((rule) => !(rule.dayOfWeek === 6 && rule.weekOfMonth === null)),
      { dayOfWeek: 6, isWorking: true, isHalfDay: true, weekOfMonth: null },
    ];
    // Jan 3 (1st Sat, half) and Jan 5 (Mon, full).
    const result = describeRange(day('2026-01-03'), day('2026-01-05'), halfSaturday, []);
    expect(result.halfDays).toBe(1);
    expect(result.workingDays).toBe(1.5);
  });

  it('returns a per-day classification so a leave screen can explain itself', () => {
    const result = describeRange(day('2026-01-24'), day('2026-01-26'), DEFAULT_WORKING_PATTERN, [
      holiday('2026-01-26', 'Republic Day'),
    ]);
    expect(result.days.map((d) => d.kind)).toEqual(['WEEKLY_OFF', 'WEEKLY_OFF', 'HOLIDAY']);
  });

  it('reports zero working days for a range entirely inside a weekend', () => {
    const result = describeRange(day('2026-01-24'), day('2026-01-25'), DEFAULT_WORKING_PATTERN, []);
    expect(result.workingDays).toBe(0);
  });

  it('handles a single-day range', () => {
    const result = describeRange(day('2026-01-05'), day('2026-01-05'), DEFAULT_WORKING_PATTERN, []);
    expect(result.calendarDays).toBe(1);
    expect(result.workingDays).toBe(1);
  });
});

describe('working days per year — the basis of the ASM-02 disparity', () => {
  it('yields roughly 285 working days in 2026, as ASM-02 states', () => {
    const { from, to } = yearBounds(2026);
    const result = describeRange(from, to, DEFAULT_WORKING_PATTERN, []);
    // The exact figure moves a day or two with the calendar; ASM-02's estimate
    // is what the earned-leave divisors were chosen against.
    expect(result.workingDays).toBeGreaterThan(280);
    expect(result.workingDays).toBeLessThan(292);
  });
});

describe('isInVacationWindow', () => {
  const windows = [
    { startDate: day('2026-05-11'), endDate: day('2026-05-24'), appliesToCadre: ['TEACHING'] },
  ];

  it('is true inside the window for the cadre it applies to', () => {
    expect(isInVacationWindow(day('2026-05-15'), windows, 'TEACHING')).toBe(true);
  });

  it('includes both endpoints', () => {
    expect(isInVacationWindow(day('2026-05-11'), windows, 'TEACHING')).toBe(true);
    expect(isInVacationWindow(day('2026-05-24'), windows, 'TEACHING')).toBe(true);
  });

  it('is false outside the window', () => {
    expect(isInVacationWindow(day('2026-05-25'), windows, 'TEACHING')).toBe(false);
  });

  it('is false for a cadre the window does not apply to', () => {
    // Non-teaching staff do not receive summer vacation, which is exactly why
    // their earned-leave accrual differs (ASM-02).
    expect(isInVacationWindow(day('2026-05-15'), windows, 'NON_TEACHING')).toBe(false);
  });

  it('applies to every cadre when the list is empty', () => {
    const universal = [{ startDate: day('2026-05-11'), endDate: day('2026-05-24'), appliesToCadre: [] }];
    expect(isInVacationWindow(day('2026-05-15'), universal, 'NON_TEACHING')).toBe(true);
  });
});

describe('monthBounds and yearBounds', () => {
  it('bounds a 31-day month', () => {
    const { from, to } = monthBounds(2026, 1);
    expect(from.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(to.toISOString().slice(0, 10)).toBe('2026-01-31');
  });

  it('bounds February in a leap year', () => {
    expect(monthBounds(2028, 2).to.toISOString().slice(0, 10)).toBe('2028-02-29');
  });

  it('bounds February in a common year', () => {
    expect(monthBounds(2026, 2).to.toISOString().slice(0, 10)).toBe('2026-02-28');
  });

  it('bounds the leave year as the calendar year (ASM-20)', () => {
    const { from, to } = yearBounds(2026);
    expect(from.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(to.toISOString().slice(0, 10)).toBe('2026-12-31');
  });
});
