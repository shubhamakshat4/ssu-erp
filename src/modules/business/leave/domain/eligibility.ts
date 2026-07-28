/**
 * Rules 1 and 18 — which leave types a person may actually apply for.
 *
 * A probationer four months in sees casual, sick and the two official duty
 * sub-types. A confirmed professor of seven years' standing sees fourteen types
 * including sabbatical. Nothing in this file knows either of those facts: it
 * reads the eligibility rows and the person, and the difference falls out.
 *
 * Rule 18 — only sick leave during notice period — needs no special case for
 * the same reason. Sick leave is the one type whose eligibility rows list
 * NOTICE_PERIOD, so it is the one type that survives the filter.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */
import { admitsCadre, type LeaveEligibilityRule, type LeaveTypeConfig } from '@/modules/business/leave/domain/leave-type';

/** What the person brings to the question. */
export interface EligibilitySubject {
  readonly cadre: string;
  readonly employmentCategory: string;
  readonly employmentStatus: string;
  readonly gender: string | null;
  readonly dateOfJoining: Date;
  /** Days already taken of each type across the career, and how many occasions. */
  readonly careerUsage?: ReadonlyMap<string, { readonly days: number; readonly events: number }>;
  /** Days worked in the twelve months before `asOf`. Maternity leave asks. */
  readonly daysWorkedInLastYear?: number;
}

export interface EligibilityVerdict {
  readonly code: string;
  readonly eligible: boolean;
  /**
   * True where the cadre rule admitted them only because it is preferred rather
   * than strict, so the application screen must ask why (ASM-11).
   */
  readonly requiresJustification: boolean;
  /** Why not, in the applicant's words. Empty where they are eligible. */
  readonly reasons: readonly string[];
}

/** Whole months of service, which is what the rules are written in. */
export function serviceMonths(dateOfJoining: Date, asOf: Date): number {
  const years = asOf.getUTCFullYear() - dateOfJoining.getUTCFullYear();
  const months = asOf.getUTCMonth() - dateOfJoining.getUTCMonth();
  const total = years * 12 + months;
  return asOf.getUTCDate() < dateOfJoining.getUTCDate() ? Math.max(total - 1, 0) : Math.max(total, 0);
}

/** Completed years of service, counted from the date of joining (ASM-04). */
export function serviceYears(dateOfJoining: Date, asOf: Date): number {
  return Math.floor(serviceMonths(dateOfJoining, asOf) / 12);
}

/**
 * Tests one eligibility rule against one person.
 *
 * A rule is a conjunction: every clause it states must hold. A type is open to
 * a person if *any* of its rules admits them, which is what lets special casual
 * leave admit consultants immediately and contract staff only past eleven
 * months without giving consultants the wait.
 */
function evaluateRule(
  rule: LeaveEligibilityRule,
  subject: EligibilitySubject,
  asOf: Date,
): { admitted: boolean; requiresJustification: boolean; reasons: string[] } {
  const reasons: string[] = [];

  const cadre = admitsCadre(rule, subject.cadre);
  if (!cadre.admitted) reasons.push(`it is not open to ${subject.cadre.toLowerCase().replace(/_/g, ' ')} staff`);

  if (
    rule.employmentCategories.length > 0 &&
    !rule.employmentCategories.includes(subject.employmentCategory)
  ) {
    reasons.push('your employment category is not eligible for it');
  }

  if (rule.employmentStatuses.length > 0 && !rule.employmentStatuses.includes(subject.employmentStatus)) {
    reasons.push(`it is not available while your employment status is ${subject.employmentStatus.toLowerCase().replace(/_/g, ' ')}`);
  }

  if (rule.minServiceMonths !== null) {
    const served = serviceMonths(subject.dateOfJoining, asOf);
    if (served < rule.minServiceMonths) {
      reasons.push(
        `it needs ${String(rule.minServiceMonths)} months of service and you have ${String(served)}`,
      );
    }
  }

  if (rule.gender !== null && subject.gender !== rule.gender) {
    reasons.push('it is not open to you');
  }

  if (rule.requiresMinDaysWorked !== null) {
    const worked = subject.daysWorkedInLastYear ?? 0;
    if (worked < rule.requiresMinDaysWorked) {
      reasons.push(
        `it needs ${String(rule.requiresMinDaysWorked)} days worked in the last twelve months and you have ${String(worked)}`,
      );
    }
  }

  return { admitted: reasons.length === 0, requiresJustification: cadre.requiresJustification, reasons };
}

/** Career maxima are about the type, not one rule, so they are checked once. */
function careerLimitReasons(type: LeaveTypeConfig, subject: EligibilitySubject): string[] {
  const used = subject.careerUsage?.get(type.code);
  if (used === undefined) return [];

  const reasons: string[] = [];
  for (const rule of type.eligibility) {
    if (rule.maxInCareer !== null && used.days >= rule.maxInCareer) {
      reasons.push(`you have used all ${String(rule.maxInCareer)} days of it available in a career`);
    }
    if (rule.maxEventsInCareer !== null && used.events >= rule.maxEventsInCareer) {
      reasons.push(`it may be taken ${String(rule.maxEventsInCareer)} times in a career and you have taken it ${String(used.events)}`);
    }
  }
  return reasons;
}

/**
 * Every type, with a verdict — not only the eligible ones.
 *
 * The application screen shows what is available; the "why can't I apply for
 * sabbatical" question is answered by the same call, which is why the
 * ineligible types come back with reasons rather than being dropped.
 */
export function evaluateEligibility(
  types: readonly LeaveTypeConfig[],
  subject: EligibilitySubject,
  asOf: Date,
): readonly EligibilityVerdict[] {
  return types.map((type) => {
    if (type.status !== 'ACTIVE') {
      return { code: type.code, eligible: false, requiresJustification: false, reasons: ['it is not in use'] };
    }

    if (type.eligibility.length === 0) {
      return { code: type.code, eligible: true, requiresJustification: false, reasons: [] };
    }

    const evaluations = type.eligibility.map((rule) => evaluateRule(rule, subject, asOf));
    const admitting = evaluations.filter((evaluation) => evaluation.admitted);
    const career = careerLimitReasons(type, subject);

    if (admitting.length === 0) {
      // The rule that came closest is the useful one to explain — the fewest
      // reasons is the fewest things standing in the way.
      const nearest = evaluations.reduce((best, current) =>
        current.reasons.length < best.reasons.length ? current : best,
      );
      return {
        code: type.code,
        eligible: false,
        requiresJustification: false,
        reasons: [...nearest.reasons, ...career],
      };
    }

    if (career.length > 0) {
      return { code: type.code, eligible: false, requiresJustification: false, reasons: career };
    }

    // Where more than one rule admits them, the kinder one wins: a rule that
    // asks for no justification means they did not need one.
    return {
      code: type.code,
      eligible: true,
      requiresJustification: admitting.every((evaluation) => evaluation.requiresJustification),
      reasons: [],
    };
  });
}

/** Just the types they may apply for, in configured order. */
export function getEligibleLeaveTypes(
  types: readonly LeaveTypeConfig[],
  subject: EligibilitySubject,
  asOf: Date,
): readonly LeaveTypeConfig[] {
  const verdicts = new Map(evaluateEligibility(types, subject, asOf).map((verdict) => [verdict.code, verdict]));
  return types.filter((type) => verdicts.get(type.code)?.eligible === true);
}
