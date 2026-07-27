/**
 * Working-day arithmetic. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * This is the single most load-bearing calculation in the system. Earned leave
 * accrues as working days ÷ a divisor (ASM-01); a casual leave application
 * excludes intervening holidays while an earned leave application includes
 * them; year-end processing prorates against it. A wrong answer here is wrong
 * in every one of those places at once, and only shows up as a balance nobody
 * can explain.
 *
 * Everything works in UTC calendar days. Dates are DATE columns, not
 * timestamps: "is the 14th a working day" must not depend on what time it is.
 */
import { toCalendarDay } from '@/lib/effective-dating';

export const DAY_MS = 86_400_000;

/** 0 = Sunday … 6 = Saturday, matching `Date.prototype.getUTCDay`. */
export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export interface WorkingPatternRule {
  readonly dayOfWeek: number;
  readonly isWorking: boolean;
  readonly isHalfDay: boolean;
  /** 1–5, the nth occurrence of that weekday in the month. Null means every week. */
  readonly weekOfMonth: number | null;
}

export interface HolidayEntry {
  readonly date: Date;
  readonly name: string;
  readonly type: 'NATIONAL' | 'FESTIVAL' | 'DECLARED' | 'RESTRICTED';
  readonly isOptional: boolean;
}

/**
 * Which occurrence of its weekday a date is within its month.
 *
 * The 8th is always the 2nd of whatever weekday it falls on; the 22nd is always
 * the 4th. That is what makes "second and fourth Saturday" expressible without
 * storing a date per month per year.
 */
export function weekOfMonth(date: Date): number {
  return Math.ceil(toCalendarDay(date).getUTCDate() / 7);
}

export function dayOfWeek(date: Date): DayOfWeek {
  return toCalendarDay(date).getUTCDay() as DayOfWeek;
}

/**
 * The pattern rule that governs a date.
 *
 * A rule naming a specific `weekOfMonth` beats the general rule for that
 * weekday, so "Saturdays are working" and "the 2nd Saturday is not" can both be
 * true without contradicting each other.
 */
export function ruleFor(
  rules: readonly WorkingPatternRule[],
  date: Date,
): WorkingPatternRule | undefined {
  const day = dayOfWeek(date);
  const occurrence = weekOfMonth(date);

  const specific = rules.find((rule) => rule.dayOfWeek === day && rule.weekOfMonth === occurrence);
  if (specific !== undefined) return specific;

  return rules.find((rule) => rule.dayOfWeek === day && rule.weekOfMonth === null);
}

/**
 * How much of a day is worked, before holidays: 1, 0.5 or 0.
 *
 * A weekday with no rule at all is treated as working. Erring the other way
 * would make an unconfigured calendar silently report a whole year of weekly
 * offs, which reads as a system that "isn't ready" rather than one that is
 * quietly wrong.
 */
export function patternWeight(rules: readonly WorkingPatternRule[], date: Date): number {
  const rule = ruleFor(rules, date);
  if (rule === undefined) return 1;
  if (!rule.isWorking) return 0;
  return rule.isHalfDay ? 0.5 : 1;
}

export type DayKind = 'FULL' | 'HALF' | 'WEEKLY_OFF' | 'HOLIDAY';

export interface DayClassification {
  readonly date: Date;
  readonly kind: DayKind;
  /** 1, 0.5 or 0. What this day contributes to a working-day count. */
  readonly weight: number;
  readonly holidayName?: string;
}

/**
 * Classifies one day.
 *
 * A declared holiday falling on a weekly off is reported as a weekly off, not
 * as a holiday: it was already not a working day, and counting it twice would
 * inflate the holiday list shown to an employee applying for leave over it.
 *
 * Optional (restricted) holidays are *not* treated as holidays here. They are
 * an entitlement the employee may choose to spend, not a day the university is
 * closed, so a leave period spanning one still counts it as a working day.
 */
export function classifyDay(
  date: Date,
  rules: readonly WorkingPatternRule[],
  holidaysByDay: ReadonlyMap<number, HolidayEntry>,
): DayClassification {
  const day = toCalendarDay(date);
  const weight = patternWeight(rules, day);

  if (weight === 0) return { date: day, kind: 'WEEKLY_OFF', weight: 0 };

  const holiday = holidaysByDay.get(day.getTime());
  if (holiday !== undefined && !holiday.isOptional) {
    return { date: day, kind: 'HOLIDAY', weight: 0, holidayName: holiday.name };
  }

  return { date: day, kind: weight === 0.5 ? 'HALF' : 'FULL', weight };
}

/** Indexes holidays by calendar day, so a range scan is a map lookup per day. */
export function indexHolidays(holidays: readonly HolidayEntry[]): ReadonlyMap<number, HolidayEntry> {
  const index = new Map<number, HolidayEntry>();
  for (const holiday of holidays) {
    index.set(toCalendarDay(holiday.date).getTime(), holiday);
  }
  return index;
}

/** Every calendar day from `from` to `to`, both included. */
export function eachDay(from: Date, to: Date): readonly Date[] {
  const start = toCalendarDay(from);
  const end = toCalendarDay(to);
  if (end.getTime() < start.getTime()) return [];

  const days: Date[] = [];
  for (let time = start.getTime(); time <= end.getTime(); time += DAY_MS) {
    days.push(new Date(time));
  }
  return days;
}

/** Calendar days between two dates, both included. Never excludes anything. */
export function countCalendarDays(from: Date, to: Date): number {
  const start = toCalendarDay(from).getTime();
  const end = toCalendarDay(to).getTime();
  if (end < start) return 0;
  return Math.round((end - start) / DAY_MS) + 1;
}

export interface WorkingDayBreakdown {
  readonly calendarDays: number;
  /** Full days plus half days at 0.5. Fractional by design — half days exist. */
  readonly workingDays: number;
  readonly fullDays: number;
  readonly halfDays: number;
  readonly weeklyOffs: number;
  readonly holidays: readonly { date: Date; name: string }[];
  readonly days: readonly DayClassification[];
}

/**
 * The full breakdown of a date range.
 *
 * Returns the per-day classification as well as the totals, because a leave
 * application has to *show* which days were excluded and why. "Seven days, four
 * chargeable" is an argument; "seven days, Sunday off, Republic Day, four
 * chargeable" is an explanation.
 */
export function describeRange(
  from: Date,
  to: Date,
  rules: readonly WorkingPatternRule[],
  holidays: readonly HolidayEntry[],
): WorkingDayBreakdown {
  const index = indexHolidays(holidays);
  const days = eachDay(from, to).map((date) => classifyDay(date, rules, index));

  return {
    calendarDays: days.length,
    workingDays: days.reduce((sum, day) => sum + day.weight, 0),
    fullDays: days.filter((day) => day.kind === 'FULL').length,
    halfDays: days.filter((day) => day.kind === 'HALF').length,
    weeklyOffs: days.filter((day) => day.kind === 'WEEKLY_OFF').length,
    holidays: days
      .filter((day) => day.kind === 'HOLIDAY')
      .map((day) => ({ date: day.date, name: day.holidayName ?? 'Holiday' })),
    days,
  };
}

/**
 * The default working pattern, per ASM-02.
 *
 * Monday to Saturday working, Sunday off, second and fourth Saturday off. This
 * is an *assumption*, not a policy statement — the leave policy never states
 * the working week, and every earned-leave balance in the system depends on it.
 * ASM-02 is the single most important item for HR to confirm.
 */
export const DEFAULT_WORKING_PATTERN: readonly WorkingPatternRule[] = Object.freeze([
  { dayOfWeek: 0, isWorking: false, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 1, isWorking: true, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 2, isWorking: true, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 3, isWorking: true, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 4, isWorking: true, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 5, isWorking: true, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 6, isWorking: true, isHalfDay: false, weekOfMonth: null },
  { dayOfWeek: 6, isWorking: false, isHalfDay: false, weekOfMonth: 2 },
  { dayOfWeek: 6, isWorking: false, isHalfDay: false, weekOfMonth: 4 },
]);

/** Whether a date falls inside a declared vacation window that applies to a cadre. */
export function isInVacationWindow(
  date: Date,
  windows: readonly { startDate: Date; endDate: Date; appliesToCadre: readonly string[] }[],
  cadre: string,
): boolean {
  const day = toCalendarDay(date).getTime();
  return windows.some((window) => {
    // An empty cadre list means every cadre.
    if (window.appliesToCadre.length > 0 && !window.appliesToCadre.includes(cadre)) return false;
    return (
      day >= toCalendarDay(window.startDate).getTime() && day <= toCalendarDay(window.endDate).getTime()
    );
  });
}

/** The first and last calendar day of a month. Used by the accrual job. */
export function monthBounds(year: number, month: number): { from: Date; to: Date } {
  return {
    from: new Date(Date.UTC(year, month - 1, 1)),
    to: new Date(Date.UTC(year, month, 0)),
  };
}

/** The first and last calendar day of a leave year (1 January to 31 December, ASM-20). */
export function yearBounds(year: number): { from: Date; to: Date } {
  return { from: new Date(Date.UTC(year, 0, 1)), to: new Date(Date.UTC(year, 11, 31)) };
}
