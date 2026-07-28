/**
 * Rules 11 to 16 — how a balance comes into being, and how it goes away.
 *
 * Earned leave accrues, fixed entitlements are credited and pro-rated, both are
 * capped at credit, both lapse or carry at year end, comp off expires on a
 * clock of its own, and earned leave can be encashed. Six rules, one file,
 * because they are the same subject seen at six moments.
 *
 * The number of working days in a month is not computed here — platform/calendar
 * owns that, and a second implementation would be a second answer. It arrives
 * as an argument.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { serviceYears } from '@/modules/business/leave/domain/eligibility';
import type { LeaveTypeConfig } from '@/modules/business/leave/domain/leave-type';

const DAY_MS = 86_400_000;

/** Rule 11 rounds to one decimal; everything else counts in halves. */
function round(value: number, places = 2): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

// ---------------------------------------------------------------------------
// Rule 11 — accrual
// ---------------------------------------------------------------------------

export interface AccrualResult {
  readonly days: number;
  readonly divisor: number | null;
  /** Set where the type does not accrue, or has no divisor for this cadre. */
  readonly reason: string | null;
}

/**
 * A month's earned leave: working days divided by the cadre's divisor.
 *
 * ASM-01 and ASM-02 together. Teaching staff divide by thirty and non-teaching
 * by eleven, so a twenty-six-day month earns 0.9 days for one and 2.4 for the
 * other. Rounded to one decimal at the point of accrual rather than carried at
 * full precision, because the ledger row an employee reads has to add up to the
 * balance beside it.
 */
export function calculateAccrual(
  type: Pick<LeaveTypeConfig, 'entitlementSource' | 'creditMethod' | 'accrualDivisorByCadre'>,
  cadre: string,
  workingDaysInPeriod: number,
): AccrualResult {
  if (type.creditMethod !== 'MONTHLY_ACCRUAL') {
    return { days: 0, divisor: null, reason: 'this type is not accrued monthly' };
  }

  const divisor = type.accrualDivisorByCadre?.[cadre];
  if (divisor === undefined || divisor <= 0) {
    return { days: 0, divisor: null, reason: `no accrual divisor is configured for ${cadre}` };
  }

  return { days: round(workingDaysInPeriod / divisor, 1), divisor, reason: null };
}

// ---------------------------------------------------------------------------
// Rule 12 — proration
// ---------------------------------------------------------------------------

export interface ProrationResult {
  readonly days: number;
  readonly fullMonths: number;
  /** 1 for a full joining month, 0.5 for half, 0 where they joined after the year. */
  readonly joiningMonthShare: number;
  readonly prorated: boolean;
}

/**
 * A mid-year joiner's share of a fixed entitlement.
 *
 * ASM-18, derived from the policy's own worked example: joining on 16 February
 * yields ten and a half days of casual leave. Joining on or before the 15th
 * credits the whole of that month, on or after the 16th credits half, and every
 * later month credits in full.
 *
 * The total is rounded to the nearest half day — that is what "half-day
 * granularity" means, and it is why a ten-day entitlement pro-rates to a number
 * an employee can actually take.
 */
export function calculateProration(
  type: Pick<LeaveTypeConfig, 'entitlementDays' | 'prorateOnJoining' | 'prorationMethod'>,
  dateOfJoining: Date,
  year: number,
): ProrationResult {
  const entitlement = type.entitlementDays ?? 0;

  const joined = toCalendarDay(dateOfJoining);
  const joinedYear = joined.getUTCFullYear();

  if (joinedYear > year) {
    return { days: 0, fullMonths: 0, joiningMonthShare: 0, prorated: true };
  }
  if (!type.prorateOnJoining || type.prorationMethod === 'NONE' || joinedYear < year) {
    return { days: round(entitlement), fullMonths: 12, joiningMonthShare: 1, prorated: false };
  }

  const monthlyRate = entitlement / 12;
  const joiningMonthShare = joined.getUTCDate() <= 15 ? 1 : 0.5;
  // The joining month is counted by its share; every later month in full.
  const fullMonths = 11 - joined.getUTCMonth();
  const raw = monthlyRate * (fullMonths + joiningMonthShare);

  return {
    days: roundToHalf(raw),
    fullMonths,
    joiningMonthShare,
    prorated: true,
  };
}

/**
 * Half-day granularity: 8.33 becomes 8.5, not 8.33.
 *
 * A value exactly between two halves rounds up, which is the employee's
 * favour. Rounding an entitlement down is the kind of decision that should be
 * made deliberately rather than by whichever way the language happens to lean.
 */
export function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

// ---------------------------------------------------------------------------
// Rule 13 — caps, applied at credit
// ---------------------------------------------------------------------------

export interface CapResult {
  readonly credited: number;
  /** What would have been credited but was not. A CAP_WITHHELD ledger row (ASM-03). */
  readonly withheld: number;
  readonly capped: boolean;
}

/**
 * Trims a credit to the accumulation cap.
 *
 * ASM-03 — the excess is never credited rather than credited and immediately
 * lapsed. Both end at the same balance, but crediting then lapsing produces two
 * ledger lines for a net-zero effect and an employee who cannot tell whether
 * they were given something or not.
 */
export function applyCap(
  type: Pick<LeaveTypeConfig, 'maxAccumulation'>,
  currentBalance: number,
  credit: number,
): CapResult {
  const cap = type.maxAccumulation;
  if (cap === null) return { credited: round(credit), withheld: 0, capped: false };

  const room = Math.max(cap - currentBalance, 0);
  const credited = Math.min(credit, room);
  return { credited: round(credited), withheld: round(credit - credited), capped: credited < credit };
}

// ---------------------------------------------------------------------------
// Rule 14 — year end
// ---------------------------------------------------------------------------

export interface YearEndResult {
  readonly carryForward: number;
  readonly lapse: number;
  readonly withheld: number;
}

/**
 * What survives 31 December.
 *
 * Casual leave lapses entirely; sick leave carries to thirty days and earned to
 * a hundred and twenty, with anything above the cap lapsing rather than being
 * withheld — withholding is what happens at credit, lapsing is what happens to
 * a balance that already exists.
 */
export function calculateYearEnd(
  type: Pick<LeaveTypeConfig, 'lapseOn' | 'carryForward' | 'maxAccumulation'>,
  balance: number,
): YearEndResult {
  if (balance <= 0) return { carryForward: 0, lapse: 0, withheld: 0 };

  if (type.lapseOn === 'YEAR_END' || !type.carryForward) {
    return { carryForward: 0, lapse: round(balance), withheld: 0 };
  }

  const cap = type.maxAccumulation;
  if (cap === null) return { carryForward: round(balance), lapse: 0, withheld: 0 };

  const carried = Math.min(balance, cap);
  return { carryForward: round(carried), lapse: round(balance - carried), withheld: 0 };
}

// ---------------------------------------------------------------------------
// Rule 15 — the fixed-day lapse
// ---------------------------------------------------------------------------

/** The day a credit expires, or null where the type does not expire that way. */
export function lapseDateFor(
  type: Pick<LeaveTypeConfig, 'lapseOn' | 'lapseAfterDays'>,
  earnedOn: Date,
): Date | null {
  if (type.lapseOn !== 'FIXED_DAYS' || type.lapseAfterDays === null) return null;
  return new Date(toCalendarDay(earnedOn).getTime() + type.lapseAfterDays * DAY_MS);
}

/**
 * Whether a credit has expired by a given day.
 *
 * Comp off earned on 1 January with a ninety-day life is still good on 31 March
 * and gone on 1 April. The boundary matters: someone will take it on the last
 * day.
 */
export function hasLapsed(
  type: Pick<LeaveTypeConfig, 'lapseOn' | 'lapseAfterDays'>,
  earnedOn: Date,
  asOf: Date,
): boolean {
  const lapseOn = lapseDateFor(type, earnedOn);
  if (lapseOn === null) return false;
  return toCalendarDay(asOf).getTime() > lapseOn.getTime();
}

// ---------------------------------------------------------------------------
// Rule 16 — encashment
// ---------------------------------------------------------------------------

/** One credit, with the day it was accrued. Encashability turns on that date. */
export interface AccrualEntry {
  readonly accruedOn: Date;
  readonly days: number;
}

export interface EncashmentResult {
  readonly eligible: boolean;
  readonly serviceYears: number;
  /** Only what accrued on or after the cut-off, and only if eligible. */
  readonly encashableDays: number;
  readonly reason: string | null;
}

/**
 * How much earned leave may be paid out.
 *
 * ASM-04 reads the policy's two sentences as answering two different questions.
 * Ten years of service is the threshold, counted from the date of joining
 * including service before 2025 — the literal reading makes nobody eligible
 * until 2035, which cannot be the intent. The 1 January 2025 clause governs
 * *which days* are encashable: only those accrued on or after it.
 *
 * This is the one rule in the engine with money at the end of it. It is also
 * the one flagged as high risk if the assumption is wrong.
 */
export function calculateEncashment(
  type: Pick<LeaveTypeConfig, 'encashable' | 'encashmentMinServiceYears' | 'encashableAccruedFrom'>,
  subject: { readonly dateOfJoining: Date; readonly accruals: readonly AccrualEntry[] },
  asOf: Date,
): EncashmentResult {
  const served = serviceYears(subject.dateOfJoining, asOf);

  if (!type.encashable) {
    return { eligible: false, serviceYears: served, encashableDays: 0, reason: 'this type cannot be encashed' };
  }

  const threshold = type.encashmentMinServiceYears;
  if (threshold !== null && served < threshold) {
    return {
      eligible: false,
      serviceYears: served,
      encashableDays: 0,
      reason: `encashment needs ${String(threshold)} years of service and you have ${String(served)}`,
    };
  }

  const from = type.encashableAccruedFrom;
  const qualifying = subject.accruals.filter(
    (entry) => from === null || toCalendarDay(entry.accruedOn).getTime() >= toCalendarDay(from).getTime(),
  );
  const days = qualifying.reduce((total, entry) => total + entry.days, 0);

  return {
    eligible: true,
    serviceYears: served,
    encashableDays: round(Math.max(days, 0)),
    reason: null,
  };
}
