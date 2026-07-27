/**
 * Affiliation rules. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * An Affiliation is a time-bounded relationship between a person and the
 * university. The rules here encode four things the PRD states and one it
 * implies:
 *
 *   1. A person may hold several concurrent affiliations; exactly one is primary.
 *   2. Transfers, promotions and additional charge create new assignment rows.
 *      An existing row's org unit or designation is never updated.
 *   3. Assignment rows of the same type must not overlap.
 *   4. A category change closes one affiliation and opens another on the same
 *      person. Never a second person.
 *   5. (Implied) Assignment and status periods must fall inside the affiliation
 *      they belong to. An assignment that starts before someone joined is not a
 *      historical fact, it is a data-entry error.
 */
import {
  closePeriodBefore,
  periodsOverlap,
  resolveAsOf,
  toCalendarDay,
  type EffectiveDated,
} from '@/lib/effective-dating';
import { ERROR_CODES, err, ok, type AppErrorDetail, type Result } from '@/lib/result';

export const AFFILIATION_TYPES = ['EMPLOYMENT', 'CONTRACT', 'GUEST_ENGAGEMENT'] as const;
export type AffiliationType = (typeof AFFILIATION_TYPES)[number];

export const EMPLOYMENT_CATEGORIES = [
  'REGULAR',
  'CONTRACT',
  'CONSULTANT',
  'GUEST_FACULTY',
  'VISITING_PROFESSOR',
  'PROFESSOR_OF_PRACTICE',
  'HONORARY',
  'COLLABORATOR',
] as const;
export type EmploymentCategory = (typeof EMPLOYMENT_CATEGORIES)[number];

export const CADRES = ['TEACHING', 'NON_TEACHING'] as const;
export type Cadre = (typeof CADRES)[number];

export const AFFILIATION_STATUSES = ['ACTIVE', 'ON_NOTICE', 'SEPARATED', 'SUSPENDED'] as const;
export type AffiliationStatus = (typeof AFFILIATION_STATUSES)[number];

export const ASSIGNMENT_TYPES = ['PRIMARY', 'ADDITIONAL_CHARGE', 'DEPUTATION'] as const;
export type AssignmentType = (typeof ASSIGNMENT_TYPES)[number];

export const ASSIGNMENT_CHANGE_REASONS = [
  'JOINING',
  'TRANSFER',
  'PROMOTION',
  'REDESIGNATION',
  'DEPUTATION',
  'ADDITIONAL_CHARGE',
  'REORGANISATION',
] as const;
export type AssignmentChangeReason = (typeof ASSIGNMENT_CHANGE_REASONS)[number];

export const EMPLOYMENT_STATUSES = [
  'PROBATION',
  'CONFIRMED',
  'PROBATION_EXTENDED',
  'NOTICE_PERIOD',
  'SEPARATED',
  'SUSPENDED',
] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

/** An affiliation reduced to the fields the rules need. */
export interface AffiliationPeriod {
  readonly id: string;
  readonly personId: string;
  readonly startDate: Date;
  readonly endDate: Date | null;
  readonly status: AffiliationStatus;
  readonly isPrimary: boolean;
  readonly employmentCategory: EmploymentCategory;
}

export interface AssignmentPeriod extends EffectiveDated {
  readonly id: string;
  readonly affiliationId: string;
  readonly assignmentType: AssignmentType;
  readonly orgUnitId: string | null;
  readonly designationId: string | null;
}

export interface StatusPeriod extends EffectiveDated {
  readonly id: string;
  readonly affiliationId: string;
  readonly status: EmploymentStatus;
}

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Rule 1 — exactly one primary
// ---------------------------------------------------------------------------

/** An affiliation still counts for the primary rule until it has been separated. */
export function isLive(affiliation: Pick<AffiliationPeriod, 'status'>): boolean {
  return affiliation.status !== 'SEPARATED';
}

/**
 * A person may hold several concurrent affiliations, of which exactly one is
 * primary. A separated affiliation is excluded: after a contract-to-regular
 * conversion the closed contract must not compete for the primary flag.
 */
export function validatePrimaryAffiliation(affiliations: readonly AffiliationPeriod[]): Result<void> {
  const live = affiliations.filter(isLive);
  if (live.length === 0) return ok(undefined);

  const primaries = live.filter((affiliation) => affiliation.isPrimary);

  if (primaries.length === 0) {
    return err(ERROR_CODES.RULE_VIOLATION, 'One of this person’s affiliations must be marked primary.');
  }
  if (primaries.length > 1) {
    return err(
      ERROR_CODES.RULE_VIOLATION,
      'A person may hold only one primary affiliation at a time.',
      primaries.map((affiliation) => ({ field: affiliation.id, message: 'is marked primary' })),
    );
  }
  return ok(undefined);
}

// ---------------------------------------------------------------------------
// Rules 3 and 5 — assignment periods
// ---------------------------------------------------------------------------

/**
 * Assignments of the *same* type must not overlap. Different types may, and
 * must: an additional charge exists precisely to run alongside a primary
 * assignment, and a deputation alongside both.
 */
export function validateAssignmentPeriods(
  existing: readonly AssignmentPeriod[],
  candidate: Omit<AssignmentPeriod, 'id'>,
  affiliation: Pick<AffiliationPeriod, 'startDate' | 'endDate'>,
): Result<void> {
  const details: AppErrorDetail[] = [];

  if (candidate.effectiveTo !== null && candidate.effectiveTo.getTime() < candidate.effectiveFrom.getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'An assignment cannot end before it begins.', [
      { field: 'effectiveTo', message: 'must be on or after the start date' },
    ]);
  }

  // Rule 5: an assignment cannot exist outside the affiliation that owns it.
  if (toCalendarDay(candidate.effectiveFrom) < toCalendarDay(affiliation.startDate)) {
    details.push({
      field: 'effectiveFrom',
      message: `cannot precede the affiliation start date of ${isoDay(affiliation.startDate)}`,
    });
  }
  if (
    affiliation.endDate !== null &&
    (candidate.effectiveTo === null || toCalendarDay(candidate.effectiveTo) > toCalendarDay(affiliation.endDate))
  ) {
    details.push({
      field: 'effectiveTo',
      message: `cannot extend past the affiliation end date of ${isoDay(affiliation.endDate)}`,
    });
  }

  if (details.length > 0) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The assignment period falls outside the affiliation.', details);
  }

  const sameType = existing.filter((row) => row.assignmentType === candidate.assignmentType);
  const clash = sameType.find((row) => periodsOverlap(row, candidate));

  if (clash !== undefined) {
    return err(
      ERROR_CODES.PERIOD_OVERLAP,
      `This ${label(candidate.assignmentType)} assignment overlaps an existing one. Close the previous assignment first.`,
      [
        {
          field: 'effectiveFrom',
          message: `overlaps the assignment effective ${isoDay(clash.effectiveFrom)} to ${
            clash.effectiveTo === null ? 'present' : isoDay(clash.effectiveTo)
          }`,
        },
      ],
    );
  }

  return ok(undefined);
}

/**
 * Plans a transfer, promotion, redesignation or reorganisation.
 *
 * Returns which row to close and on what day, plus the row to insert. It never
 * returns an edit to the old row's org unit or designation — that is rule 2,
 * and it is the difference between a history and a current-state table
 * pretending to be one.
 */
export interface AssignmentChangePlan {
  readonly closeAssignmentId: string | null;
  readonly closeOn: Date | null;
  readonly effectiveFrom: Date;
}

export function planAssignmentChange(
  existing: readonly AssignmentPeriod[],
  assignmentType: AssignmentType,
  effectiveFrom: Date,
): Result<AssignmentChangePlan> {
  const from = toCalendarDay(effectiveFrom);
  const open = existing.filter((row) => row.assignmentType === assignmentType && row.effectiveTo === null);

  if (open.length === 0) {
    return ok({ closeAssignmentId: null, closeOn: null, effectiveFrom: from });
  }
  if (open.length > 1) {
    return err(
      ERROR_CODES.PERIOD_OVERLAP,
      'More than one open assignment of this type already exists. The history needs correcting before adding another.',
    );
  }

  const current = open[0] as AssignmentPeriod;
  if (toCalendarDay(current.effectiveFrom).getTime() >= from.getTime()) {
    return err(
      ERROR_CODES.PERIOD_INVALID,
      'The new assignment must start after the current one began.',
      [
        {
          field: 'effectiveFrom',
          message: `the current assignment began ${isoDay(current.effectiveFrom)}`,
        },
      ],
    );
  }

  return ok({
    closeAssignmentId: current.id,
    closeOn: closePeriodBefore(from).effectiveTo,
    effectiveFrom: from,
  });
}

/** The assignment in effect on a date. The only correct way to answer "which department?". */
export function resolveAssignmentOn(
  assignments: readonly AssignmentPeriod[],
  asOf: Date,
  assignmentType: AssignmentType = 'PRIMARY',
): AssignmentPeriod | null {
  return resolveAsOf(
    assignments.filter((row) => row.assignmentType === assignmentType),
    asOf,
  );
}

// ---------------------------------------------------------------------------
// Employment status
// ---------------------------------------------------------------------------

/**
 * Which status transitions are legitimate.
 *
 * Deliberately permissive about suspension, which can interrupt any state and
 * return to it, and strict about SEPARATED, which is terminal. Guessing a
 * stricter rule than the policy states would block real HR cases; guessing a
 * looser one for separation would let a separated employee accrue leave.
 */
const ALLOWED_TRANSITIONS: Record<EmploymentStatus, readonly EmploymentStatus[]> = {
  PROBATION: ['CONFIRMED', 'PROBATION_EXTENDED', 'NOTICE_PERIOD', 'SUSPENDED', 'SEPARATED'],
  PROBATION_EXTENDED: ['CONFIRMED', 'NOTICE_PERIOD', 'SUSPENDED', 'SEPARATED'],
  CONFIRMED: ['NOTICE_PERIOD', 'SUSPENDED', 'SEPARATED'],
  NOTICE_PERIOD: ['SEPARATED', 'CONFIRMED', 'SUSPENDED'],
  SUSPENDED: ['CONFIRMED', 'PROBATION', 'PROBATION_EXTENDED', 'NOTICE_PERIOD', 'SEPARATED'],
  SEPARATED: [],
};

export function validateStatusTransition(from: EmploymentStatus | null, to: EmploymentStatus): Result<void> {
  // No history yet: any status is a legitimate opening position, because a
  // migrated employee may join the system already confirmed.
  if (from === null) return ok(undefined);

  if (from === to) {
    return err(ERROR_CODES.INVALID_STATE_TRANSITION, `The employment status is already ${label(to)}.`);
  }

  if (!(ALLOWED_TRANSITIONS[from] ?? []).includes(to)) {
    return err(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      `An employee cannot move from ${label(from)} to ${label(to)}.`,
      from === 'SEPARATED'
        ? [{ message: 'a separated affiliation is closed; open a new affiliation instead' }]
        : undefined,
    );
  }

  return ok(undefined);
}

export function validateStatusPeriod(
  existing: readonly StatusPeriod[],
  effectiveFrom: Date,
  affiliation: Pick<AffiliationPeriod, 'startDate' | 'endDate'>,
): Result<void> {
  const from = toCalendarDay(effectiveFrom);

  if (from.getTime() < toCalendarDay(affiliation.startDate).getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'An employment status cannot start before the affiliation does.', [
      { field: 'effectiveFrom', message: `the affiliation began ${isoDay(affiliation.startDate)}` },
    ]);
  }

  if (affiliation.endDate !== null && from.getTime() > toCalendarDay(affiliation.endDate).getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'An employment status cannot start after the affiliation ends.', [
      { field: 'effectiveFrom', message: `the affiliation ended ${isoDay(affiliation.endDate)}` },
    ]);
  }

  const latest = latestStatus(existing);
  if (latest !== null && toCalendarDay(latest.effectiveFrom).getTime() >= from.getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The new status must take effect after the current one began.', [
      { field: 'effectiveFrom', message: `the current status began ${isoDay(latest.effectiveFrom)}` },
    ]);
  }

  return ok(undefined);
}

export function latestStatus(existing: readonly StatusPeriod[]): StatusPeriod | null {
  return existing.reduce<StatusPeriod | null>((latest, row) => {
    if (latest === null) return row;
    return row.effectiveFrom.getTime() > latest.effectiveFrom.getTime() ? row : latest;
  }, null);
}

/** The employment status in effect on a date. Drives leave eligibility. */
export function resolveStatusOn(history: readonly StatusPeriod[], asOf: Date): StatusPeriod | null {
  return resolveAsOf(history, asOf);
}

// ---------------------------------------------------------------------------
// Rule 4 — category change
// ---------------------------------------------------------------------------

export interface CategoryChangePlan {
  readonly closeAffiliationId: string;
  readonly closeOn: Date;
  readonly newStartDate: Date;
}

/**
 * Plans a category change, such as contract to regular.
 *
 * The outgoing affiliation is closed the day before the new one starts, and a
 * new affiliation opens on the *same person*. Two affiliations, one person, two
 * category periods — never a second person record.
 */
export function planCategoryChange(
  current: AffiliationPeriod,
  newCategory: EmploymentCategory,
  effectiveFrom: Date,
): Result<CategoryChangePlan> {
  const from = toCalendarDay(effectiveFrom);

  if (current.employmentCategory === newCategory) {
    return err(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      `This affiliation is already in the ${label(newCategory)} category.`,
    );
  }

  if (current.status === 'SEPARATED') {
    return err(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      'A separated affiliation cannot change category. Open a new affiliation instead.',
    );
  }

  if (from.getTime() <= toCalendarDay(current.startDate).getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The new category must start after the current affiliation began.', [
      { field: 'effectiveFrom', message: `the current affiliation began ${isoDay(current.startDate)}` },
    ]);
  }

  if (current.endDate !== null && from.getTime() > toCalendarDay(current.endDate).getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The current affiliation has already ended before that date.', [
      { field: 'effectiveFrom', message: `the current affiliation ended ${isoDay(current.endDate)}` },
    ]);
  }

  return ok({
    closeAffiliationId: current.id,
    closeOn: new Date(from.getTime() - DAY_MS),
    newStartDate: from,
  });
}

// ---------------------------------------------------------------------------
// Reporting chain
// ---------------------------------------------------------------------------

export interface ReportingLink {
  readonly affiliationId: string;
  readonly reportsToAffiliationId: string | null;
}

/**
 * Walks a reporting chain, stopping at the top or at a cycle.
 *
 * Cycles are not hypothetical: two heads of department can end up recorded as
 * reporting to each other through an ordinary sequence of transfers, and an
 * approval router that follows that chain would loop forever. The chain is
 * returned truncated rather than thrown away, so the UI can show what was
 * resolved and flag where it stopped.
 */
export interface ReportingChainResult {
  readonly chain: readonly string[];
  readonly truncatedByCycle: boolean;
  readonly truncatedByDepth: boolean;
}

export const MAX_REPORTING_DEPTH = 20;

export function walkReportingChain(
  startAffiliationId: string,
  supervisorOf: (affiliationId: string) => string | null,
  maxDepth: number = MAX_REPORTING_DEPTH,
): ReportingChainResult {
  const chain: string[] = [];
  const seen = new Set<string>([startAffiliationId]);

  let current = supervisorOf(startAffiliationId);

  while (current !== null) {
    if (seen.has(current)) {
      return { chain, truncatedByCycle: true, truncatedByDepth: false };
    }
    if (chain.length >= maxDepth) {
      return { chain, truncatedByCycle: false, truncatedByDepth: true };
    }
    seen.add(current);
    chain.push(current);
    current = supervisorOf(current);
  }

  return { chain, truncatedByCycle: false, truncatedByDepth: false };
}

// ---------------------------------------------------------------------------
// Affiliation validation
// ---------------------------------------------------------------------------

export interface AffiliationInput {
  readonly startDate: Date;
  readonly endDate?: Date | null;
  readonly type: AffiliationType;
  readonly employmentCategory: EmploymentCategory;
  readonly cadre: Cadre;
}

/**
 * Categories that are inherently fixed-term. A guest engagement without an end
 * date is almost always a data-entry slip, and it silently grants leave
 * entitlements the person is not eligible for.
 */
const FIXED_TERM_CATEGORIES: readonly EmploymentCategory[] = [
  'CONTRACT',
  'CONSULTANT',
  'GUEST_FACULTY',
  'VISITING_PROFESSOR',
];

export function validateAffiliation(input: AffiliationInput): Result<void> {
  const details: AppErrorDetail[] = [];

  if (input.endDate != null && toCalendarDay(input.endDate) < toCalendarDay(input.startDate)) {
    details.push({ field: 'endDate', message: 'cannot be before the start date' });
  }

  if (input.type === 'GUEST_ENGAGEMENT' && input.endDate == null) {
    details.push({ field: 'endDate', message: 'a guest engagement must have an end date' });
  }

  if (FIXED_TERM_CATEGORIES.includes(input.employmentCategory) && input.endDate == null) {
    details.push({
      field: 'endDate',
      message: `a ${label(input.employmentCategory)} engagement must have an end date`,
    });
  }

  if (details.length > 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'The affiliation dates need correcting.', details);
  }
  return ok(undefined);
}

/** Whole years of service on a date, across a single affiliation. */
export function serviceYearsOn(affiliation: Pick<AffiliationPeriod, 'startDate'>, asOf: Date): number {
  const start = toCalendarDay(affiliation.startDate);
  const on = toCalendarDay(asOf);
  let years = on.getUTCFullYear() - start.getUTCFullYear();
  const monthDelta = on.getUTCMonth() - start.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && on.getUTCDate() < start.getUTCDate())) years -= 1;
  return Math.max(years, 0);
}

// ---------------------------------------------------------------------------

function isoDay(date: Date): string {
  return toCalendarDay(date).toISOString().slice(0, 10);
}

/** Turns SCREAMING_SNAKE into readable prose for a user-facing message. */
function label(value: string): string {
  return value.toLowerCase().replace(/_/g, ' ');
}
