/**
 * Rule 2 and rule 3 — how many days a request actually costs.
 *
 * The PRD calls the holiday distinction the single most important behaviour in
 * the system, and it is: two people taking the same Monday-to-Friday with a
 * festival on the Wednesday are charged four days as casual leave and five as
 * earned leave. Nothing about the dates differs. Only the flag does.
 *
 * This function does not decide which days are working days — platform/calendar
 * does, and nothing else may. What arrives here is that module's per-day
 * classification; what leaves is what each day costs the employee's balance.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */

/** One day, as platform/calendar classified it. */
export interface ClassifiedDay {
  readonly date: Date;
  readonly kind: 'FULL' | 'HALF' | 'WEEKLY_OFF' | 'HOLIDAY';
  readonly holidayName?: string;
}

export const LEAVE_DAY_TYPES = ['FULL', 'HALF', 'HOLIDAY_EXCLUDED', 'WEEKLY_OFF'] as const;
export type LeaveDayType = (typeof LEAVE_DAY_TYPES)[number];

export const HALF_DAY_SESSIONS = ['FIRST', 'SECOND'] as const;
export type HalfDaySession = (typeof HALF_DAY_SESSIONS)[number];

export interface LeaveDayDetail {
  readonly date: Date;
  readonly dayType: LeaveDayType;
  /** What this day costs: 1, 0.5 or 0. */
  readonly chargedDays: number;
  readonly holidayName: string | null;
}

export interface LeaveDayCalculation {
  readonly calendarDays: number;
  /** What the balance is charged. Fractional where a half day is taken. */
  readonly chargeableDays: number;
  /** Named, because the applicant is shown which holidays were free. */
  readonly excludedHolidays: readonly { readonly date: Date; readonly name: string }[];
  readonly excludedWeeklyOffs: number;
  readonly days: readonly LeaveDayDetail[];
  /** Set where a half day was asked for but the type does not permit one. */
  readonly halfDayRefused: boolean;
}

/** The rules this calculation reads. A slice of the leave type, not all of it. */
export interface DayCountRules {
  readonly countsInterveningHolidays: boolean;
  readonly allowsHalfDay: boolean;
}

export interface HalfDayRequest {
  readonly isHalfDay: boolean;
  readonly session?: HalfDaySession;
}

/**
 * What a date range costs under one leave type.
 *
 * For `counts_intervening_holidays = false` a holiday or weekly off inside the
 * range is free and appears in the breakdown as such. For `true` every calendar
 * day in the range is charged, holidays included — earned leave is a block of
 * time away, not a tally of working days.
 *
 * A half day is only meaningful on a single chargeable day. Asking for one over
 * a week is not a smaller week; it is a mistake, and it is reported rather than
 * silently rounded.
 */
export function calculateLeaveDays(
  rules: DayCountRules,
  days: readonly ClassifiedDay[],
  halfDay: HalfDayRequest = { isHalfDay: false },
): LeaveDayCalculation {
  const details: LeaveDayDetail[] = [];
  const excludedHolidays: { date: Date; name: string }[] = [];
  let excludedWeeklyOffs = 0;

  for (const day of days) {
    if (rules.countsInterveningHolidays) {
      // Every calendar day counts. A half working day still costs a whole one:
      // the employee is away for it either way.
      details.push({
        date: day.date,
        dayType: 'FULL',
        chargedDays: 1,
        holidayName: day.holidayName ?? null,
      });
      continue;
    }

    if (day.kind === 'HOLIDAY') {
      const name = day.holidayName ?? 'Holiday';
      excludedHolidays.push({ date: day.date, name });
      details.push({ date: day.date, dayType: 'HOLIDAY_EXCLUDED', chargedDays: 0, holidayName: name });
      continue;
    }

    if (day.kind === 'WEEKLY_OFF') {
      excludedWeeklyOffs += 1;
      details.push({ date: day.date, dayType: 'WEEKLY_OFF', chargedDays: 0, holidayName: null });
      continue;
    }

    // A half working day in the calendar — a short Saturday — costs half.
    const charged = day.kind === 'HALF' ? 0.5 : 1;
    details.push({
      date: day.date,
      dayType: day.kind === 'HALF' ? 'HALF' : 'FULL',
      chargedDays: charged,
      holidayName: null,
    });
  }

  const chargeable = details.filter((detail) => detail.chargedDays > 0);
  let halfDayRefused = false;
  let finalDays = details;

  if (halfDay.isHalfDay) {
    if (!rules.allowsHalfDay || chargeable.length !== 1) {
      halfDayRefused = true;
    } else {
      const only = chargeable[0];
      finalDays = details.map((detail) =>
        detail === only
          ? { ...detail, dayType: 'HALF' as const, chargedDays: detail.chargedDays / 2 }
          : detail,
      );
    }
  }

  return {
    calendarDays: days.length,
    chargeableDays: round(finalDays.reduce((total, detail) => total + detail.chargedDays, 0)),
    excludedHolidays,
    excludedWeeklyOffs,
    days: finalDays,
    halfDayRefused,
  };
}

/** Days are counted in halves; floating point is not. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}
