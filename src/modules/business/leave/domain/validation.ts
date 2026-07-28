/**
 * Rules 3, 4, 6, 7, 8, 9, 10 and 17 — everything that can stop a submission.
 *
 * Every problem carries the clause it comes from. The person reading it is an
 * HR executive or an employee, not a developer, so the message is a sentence
 * about the policy and the clause is what lets them check it.
 *
 * Nothing here reads a number of its own. Three days, seven days, ninety days:
 * all of them arrive on the leave type.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */
import { toCalendarDay } from '@/lib/effective-dating';
import type { LeaveDayCalculation } from '@/modules/business/leave/domain/day-count';
import type { LeaveTypeConfig } from '@/modules/business/leave/domain/leave-type';
import { applyConsecutiveLimit, type ConsecutiveLimitOutcome, type OverflowPlan } from '@/modules/business/leave/domain/overflow';

const DAY_MS = 86_400_000;

export const VALIDATION_SEVERITIES = ['BLOCK', 'WARN'] as const;
export type ValidationSeverity = (typeof VALIDATION_SEVERITIES)[number];

export interface ValidationProblem {
  readonly rule: string;
  /** The policy clause or assumption the rule comes from. */
  readonly clause: string;
  readonly message: string;
  readonly severity: ValidationSeverity;
}

export interface ValidationResult {
  readonly ok: boolean;
  readonly problems: readonly ValidationProblem[];
  readonly warnings: readonly ValidationProblem[];
  readonly consecutive: ConsecutiveLimitOutcome;
}

/** An existing application this one might collide with. */
export interface NeighbouringLeave {
  readonly leaveTypeCode: string;
  readonly fromDate: Date;
  readonly toDate: Date;
}

export interface ApplicationInput {
  readonly fromDate: Date;
  readonly toDate: Date;
  readonly isHalfDay: boolean;
  readonly reason: string | null;
  readonly isEmergency: boolean;
  readonly emergencyReason: string | null;
  readonly documentId: string | null;
  readonly relieverAffiliationId: string | null;
  readonly justification: string | null;
  /** The authority's ASM-08 discretion, where they have already exercised it. */
  readonly authorityOverride: boolean;
}

export interface ValidationContext {
  readonly today: Date;
  readonly calculation: LeaveDayCalculation;
  readonly overflow: OverflowPlan;
  /** Approved leave that abuts or overlaps, with whether the pair is permitted. */
  readonly neighbours: readonly (NeighbouringLeave & { readonly combinationAllowed: boolean; readonly note: string | null })[];
  /** True where the cadre rule admitted them only because it is preferred (ASM-11). */
  readonly requiresJustification: boolean;
  /** Whether the chosen reliever is a different, active, unengaged person. */
  readonly reliever?: {
    readonly exists: boolean;
    readonly isSelf: boolean;
    readonly isActive: boolean;
    readonly isOnLeave: boolean;
  };
}

const between = (a: Date, b: Date): number =>
  Math.round((toCalendarDay(b).getTime() - toCalendarDay(a).getTime()) / DAY_MS);

/**
 * Everything that can refuse an application, checked at once.
 *
 * All the problems are returned rather than the first: an applicant who fixes
 * the notice period only to be told about the missing certificate has been made
 * to submit twice for one mistake.
 */
export function validateApplication(
  type: LeaveTypeConfig,
  input: ApplicationInput,
  context: ValidationContext,
): ValidationResult {
  const problems: ValidationProblem[] = [];
  const warnings: ValidationProblem[] = [];

  const block = (rule: string, clause: string, message: string): void => {
    problems.push({ rule, clause, message, severity: 'BLOCK' });
  };
  const warn = (rule: string, clause: string, message: string): void => {
    warnings.push({ rule, clause, message, severity: 'WARN' });
  };

  const days = context.calculation.chargeableDays;

  if (between(input.fromDate, input.toDate) < 0) {
    block('DATE_RANGE', 'General', 'The last day cannot fall before the first.');
  }

  // Rule 3 — half days
  if (input.isHalfDay && !type.allowsHalfDay) {
    block('HALF_DAY', 'ASM-17', `${type.name} cannot be taken as a half day.`);
  } else if (context.calculation.halfDayRefused) {
    block('HALF_DAY', 'ASM-17', 'A half day can only be taken on a single working day.');
  }

  if (days <= 0 && problems.length === 0) {
    block(
      'NO_CHARGEABLE_DAYS',
      'Policy 3.4',
      'Every day in that range is a holiday or a weekly off, so there is nothing to apply for.',
    );
  }

  // Rule 4 — the consecutive limit, and ASM-08's discretion
  const consecutive = applyConsecutiveLimit(type, days, { authorityOverride: input.authorityOverride });
  if (consecutive.exceeded && consecutive.blocks) {
    block(
      'CONSECUTIVE_LIMIT',
      'ASM-08',
      `${type.name} cannot be taken for more than ${String(type.maxConsecutiveDays ?? 0)} days at a time.`,
    );
  } else if (consecutive.exceeded && !consecutive.overridden && consecutive.beyondLimit > 0) {
    warn(
      'CONSECUTIVE_LIMIT',
      'ASM-08',
      `${type.name} runs to ${String(type.maxConsecutiveDays ?? 0)} days at a time. ${String(consecutive.beyondLimit)} ${consecutive.beyondLimit === 1 ? 'day' : 'days'} beyond that will be charged elsewhere unless the approving authority exercises discretion.`,
    );
  }

  // Rule 5 — the balance, expressed as the plan the applicant sees before submitting
  if (context.overflow.unmetDays > 0) {
    block(
      'BALANCE',
      'Policy 3.4',
      `There is nothing left to charge ${String(context.overflow.unmetDays)} ${context.overflow.unmetDays === 1 ? 'day' : 'days'} to.`,
    );
  } else if (context.overflow.usesFallback) {
    warn(
      'BALANCE',
      'Policy 3.4',
      `Your balance does not cover the whole request. It will be charged as ${context.overflow.segments.map((segment) => `${String(segment.days)} ${segment.days === 1 ? 'day' : 'days'} ${segment.code}`).join(', ')}.`,
    );
  }

  // Rule 6 — prohibited combinations with leave that abuts or overlaps
  for (const neighbour of context.neighbours) {
    if (neighbour.combinationAllowed) continue;
    block(
      'COMBINATION',
      'Policy 3.4',
      neighbour.note ??
        `${type.code} cannot follow or overlap ${neighbour.leaveTypeCode}, and you have ${neighbour.leaveTypeCode} approved for those dates.`,
    );
  }

  const noticeGiven = between(context.today, input.fromDate);

  // Rule 8 — no retrospective filing, except where the type permits it
  if (noticeGiven < 0 && !type.allowsBackdated) {
    block(
      'BACKDATED',
      'Policy 3.2',
      `${type.name} has to be applied for before it starts. Only leave that permits retrospective filing can be applied for after the event.`,
    );
  } else if (noticeGiven < 0 && type.allowsBackdated && input.documentId === null) {
    block(
      'BACKDATED',
      'Policy 3.2',
      'Leave applied for after the event needs a supporting document.',
    );
  }

  // Rule 7 — advance notice
  const required = type.minAdvanceNoticeDays ?? 0;
  if (noticeGiven >= 0 && required > 0 && noticeGiven < required) {
    if (input.isEmergency) {
      if (input.emergencyReason === null || input.emergencyReason.trim() === '') {
        block('ADVANCE_NOTICE', 'Policy 3.4', 'An emergency application has to say what the emergency is.');
      } else {
        warn(
          'ADVANCE_NOTICE',
          'Policy 3.4',
          `${type.name} normally needs ${String(required)} days' notice. This was filed as an emergency.`,
        );
      }
    } else if (!type.allowsBackdated) {
      block(
        'ADVANCE_NOTICE',
        'Policy 3.4',
        `${type.name} needs ${String(required)} days' notice and this gives ${String(noticeGiven)}. Flag it as an emergency with a reason if it cannot wait.`,
      );
    }
  }

  // Rule 9 — documents
  const threshold = type.documentRequiredAfterDays;
  const documentRequired =
    type.requiresDocument || (threshold !== null && days > threshold);
  if (documentRequired && input.documentId === null) {
    block(
      'DOCUMENT',
      'Policy 3.4',
      threshold !== null && !type.requiresDocument
        ? `${type.name} beyond ${String(threshold)} days needs a supporting document.`
        : `${type.name} needs a supporting document.`,
    );
  }

  // Rule 10 — relievers
  if (type.requiresReliever) {
    const reliever = context.reliever;
    if (input.relieverAffiliationId === null || reliever === undefined || !reliever.exists) {
      block('RELIEVER', 'Policy 3.4', `${type.name} needs a reliever to cover your duties.`);
    } else if (reliever.isSelf) {
      block('RELIEVER', 'Policy 3.4', 'You cannot be your own reliever.');
    } else if (!reliever.isActive) {
      block('RELIEVER', 'Policy 3.4', 'The reliever has to be a serving employee.');
    } else if (reliever.isOnLeave) {
      block('RELIEVER', 'Policy 3.4', 'The reliever is themselves on approved leave for those dates.');
    }
  }

  // ASM-11 — the other cadre may apply, but has to say why
  if (context.requiresJustification && (input.justification === null || input.justification.trim() === '')) {
    block(
      'JUSTIFICATION',
      'ASM-11',
      `${type.name} is intended for the other cadre. Say why you need it and the approving authority will decide.`,
    );
  }

  if (type.requiresBond && input.documentId === null) {
    block('BOND', 'Policy 3.4', `${type.name} requires a bond before it can be granted.`);
  }

  return { ok: problems.length === 0, problems, warnings, consecutive };
}

/** Whether two date ranges touch — overlapping or merely adjacent both count. */
export function abutsOrOverlaps(
  a: { readonly fromDate: Date; readonly toDate: Date },
  b: { readonly fromDate: Date; readonly toDate: Date },
): boolean {
  const aFrom = toCalendarDay(a.fromDate).getTime();
  const aTo = toCalendarDay(a.toDate).getTime();
  const bFrom = toCalendarDay(b.fromDate).getTime();
  const bTo = toCalendarDay(b.toDate).getTime();
  // A day either side, so leave that starts the morning after another ends is
  // still a combination — which is exactly how a prohibited pair gets taken.
  return aFrom - DAY_MS <= bTo && bFrom - DAY_MS <= aTo;
}
