/**
 * Applying for leave, and what happens to it afterwards.
 *
 * The rules engine decides; this service gathers what it needs and records what
 * it decided. Nothing here knows a leave rule — every number comes from the
 * configuration and every judgement from business/leave/domain.
 *
 * Two things are worth knowing before reading:
 *
 *   - Working days are never computed here. platform/calendar owns that, and a
 *     second implementation would be a second, silently different answer.
 *   - Approval is not decided here either. The application is submitted to
 *     platform/approval and the decision arrives back as a domain event. That is
 *     what keeps approval logic out of a business module (guardrail 6).
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { events } from '@/lib/events';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import {
  getCombinationMatrix,
  getFallbackChain,
  getLeaveType,
  getLeaveTypes,
} from '@/modules/business/leave/application/leave-config.service';
import {
  appendToLedger,
  getAvailableDays,
  refreshBalance,
} from '@/modules/business/leave/application/leave-ledger.service';
import { calculateLeaveDays, type HalfDaySession } from '@/modules/business/leave/domain/day-count';
import { evaluateEligibility } from '@/modules/business/leave/domain/eligibility';
import type { LeaveTypeConfig } from '@/modules/business/leave/domain/leave-type';
import {
  allocateDaysToPlan,
  applyConsecutiveLimit,
  describeOverflowPlan,
  resolveOverflow,
  toOverflowChain,
  type AllocatedDay,
  type ConsecutiveLimitOutcome,
  type OverflowPlan,
} from '@/modules/business/leave/domain/overflow';
import { checkVacationQuota, type QuotaResult } from '@/modules/business/leave/domain/vacation-quota';
import {
  validateApplication,
  type ValidationProblem,
  type ValidationResult,
} from '@/modules/business/leave/domain/validation';
import {
  findApplicationByApprovalRequest,
  findApplicationById,
  findLeaveInWindow,
  findNeighbouringLeave,
  insertApplication,
  replaceApplicationDays,
  searchApplications,
  summariseCareerUsage,
  updateApplication,
} from '@/modules/business/leave/infrastructure/leave-application.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import {
  getActiveAffiliationsForPerson,
  getAffiliation,
  resolveAssignmentAsOf,
  resolveStatusAsOf,
  searchAffiliations,
} from '@/modules/platform/affiliation/api';
import { submitForApproval } from '@/modules/platform/approval/api';
import { diffFields, fieldsOnCreate, recordAudit } from '@/modules/platform/audit/api';
import { describeWorkingDays } from '@/modules/platform/calendar/api';
import { getPerson, getPersonSummaries } from '@/modules/platform/identity/api';

const ENTITY_APPLICATION = 'leave_application';
const REFERENCE_TYPE = 'leave_application';

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const round = (value: number): number => Math.round(value * 100) / 100;
const yearOf = (date: Date): number => toCalendarDay(date).getUTCFullYear();

export const LEAVE_APPLICATION_STATUSES = [
  'DRAFT',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'RETURNED',
  'CANCELLED',
  'WITHDRAWN',
] as const;
export type LeaveApplicationStatus = (typeof LEAVE_APPLICATION_STATUSES)[number];

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface LeaveApplicationDayView {
  readonly date: Date;
  readonly dayType: 'FULL' | 'HALF' | 'HOLIDAY_EXCLUDED' | 'WEEKLY_OFF';
  readonly chargedDays: number;
  readonly chargedToCode: string | null;
  readonly holidayName: string | null;
}

export interface LeaveApplicationView {
  readonly id: string;
  readonly affiliationId: string;
  readonly leaveTypeId: string;
  readonly leaveTypeCode: string;
  readonly leaveTypeName: string;
  readonly fromDate: Date;
  readonly toDate: Date;
  readonly isHalfDay: boolean;
  readonly halfDaySession: HalfDaySession | null;
  readonly totalDays: number;
  readonly workingDays: number;
  readonly reason: string | null;
  readonly contactDuringLeave: string | null;
  readonly justification: string | null;
  readonly relieverAffiliationId: string | null;
  readonly handoverNotes: string | null;
  readonly documentId: string | null;
  readonly bondDocumentId: string | null;
  readonly status: LeaveApplicationStatus;
  readonly approvalRequestId: string | null;
  readonly overflowPlan: OverflowPlan | null;
  readonly isEmergency: boolean;
  readonly emergencyReason: string | null;
  readonly authorityOverride: boolean;
  readonly authorityOverrideReason: string | null;
  readonly parentApplicationId: string | null;
  readonly externalAssignment: boolean;
  readonly cancellationReason: string | null;
  readonly days: readonly LeaveApplicationDayView[];
  readonly createdAt: Date;
}

type ApplicationRow = NonNullable<Awaited<ReturnType<typeof findApplicationById>>>;

function toView(row: ApplicationRow): LeaveApplicationView {
  return {
    id: row.id,
    affiliationId: row.affiliationId,
    leaveTypeId: row.leaveTypeId,
    leaveTypeCode: row.leaveType.code,
    leaveTypeName: row.leaveType.name,
    fromDate: row.fromDate,
    toDate: row.toDate,
    isHalfDay: row.isHalfDay,
    halfDaySession: row.halfDaySession as HalfDaySession | null,
    totalDays: num(row.totalDays),
    workingDays: num(row.workingDays),
    reason: row.reason,
    contactDuringLeave: row.contactDuringLeave,
    justification: row.justification,
    relieverAffiliationId: row.relieverAffiliationId,
    handoverNotes: row.handoverNotes,
    documentId: row.documentId,
    bondDocumentId: row.bondDocumentId,
    status: row.status as LeaveApplicationStatus,
    approvalRequestId: row.approvalRequestId,
    overflowPlan: (row.overflowPlan as OverflowPlan | null) ?? null,
    isEmergency: row.isEmergency,
    emergencyReason: row.emergencyReason,
    authorityOverride: row.authorityOverride,
    authorityOverrideReason: row.authorityOverrideReason,
    parentApplicationId: row.parentApplicationId,
    externalAssignment: row.externalAssignment,
    cancellationReason: row.cancellationReason,
    days: row.days.map((day) => ({
      date: day.date,
      dayType: day.dayType as LeaveApplicationDayView['dayType'],
      chargedDays: num(day.chargedDays),
      chargedToCode: null,
      holidayName: day.holidayName,
    })),
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// The live panel
// ---------------------------------------------------------------------------

export interface ApplyInput {
  readonly affiliationId: string;
  readonly leaveTypeCode: string;
  readonly fromDate: Date;
  readonly toDate: Date;
  readonly isHalfDay?: boolean;
  readonly halfDaySession?: HalfDaySession | null;
  readonly reason?: string | null;
  readonly contactDuringLeave?: string | null;
  readonly justification?: string | null;
  readonly relieverAffiliationId?: string | null;
  readonly handoverNotes?: string | null;
  readonly documentId?: string | null;
  readonly bondDocumentId?: string | null;
  readonly isEmergency?: boolean;
  readonly emergencyReason?: string | null;
  readonly externalAssignment?: boolean;
  readonly parentApplicationId?: string | null;
  /** Set only by an approver exercising ASM-08 discretion, never by an applicant. */
  readonly authorityOverride?: boolean;
}

export interface LeaveApplicationPreview {
  readonly leaveTypeCode: string;
  readonly leaveTypeName: string;
  readonly calendarDays: number;
  readonly chargeableDays: number;
  readonly excludedHolidays: readonly { readonly date: Date; readonly name: string }[];
  readonly excludedWeeklyOffs: number;
  readonly days: readonly AllocatedDay[];
  readonly overflow: OverflowPlan;
  readonly overflowDescription: string;
  readonly consecutive: ConsecutiveLimitOutcome;
  readonly balanceBefore: number;
  readonly balanceAfter: number;
  readonly problems: readonly ValidationProblem[];
  readonly warnings: readonly ValidationProblem[];
  readonly ok: boolean;
  readonly requiresJustification: boolean;
  readonly quota: QuotaResult | null;
}

/**
 * Everything the apply screen shows, computed without writing anything.
 *
 * The overflow plan is here rather than discovered at submission because an
 * employee who thinks they took a week of sick leave should not find out a day
 * of it was unpaid when the payslip arrives.
 */
export async function previewApplication(
  actor: Actor,
  input: ApplyInput,
  tx?: Tx,
): Promise<Result<LeaveApplicationPreview>> {
  const gathered = await gather(actor, input, null, tx);
  if (isErr(gathered)) return gathered;
  return ok(gathered.data.preview);
}

interface Gathered {
  readonly preview: LeaveApplicationPreview;
  readonly type: LeaveTypeConfig;
  readonly validation: ValidationResult;
}

async function gather(
  actor: Actor,
  input: ApplyInput,
  excludeApplicationId: string | null,
  tx?: Tx,
): Promise<Result<Gathered>> {
  const from = toCalendarDay(input.fromDate);
  const to = toCalendarDay(input.toDate);
  if (to.getTime() < from.getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The last day cannot fall before the first.');
  }

  const [affiliationResult, typeResult, typesResult] = await Promise.all([
    getAffiliation(actor, input.affiliationId),
    getLeaveType(actor, input.leaveTypeCode.toUpperCase(), tx),
    getLeaveTypes(actor, { includeInactive: false }, tx),
  ]);
  if (isErr(affiliationResult)) return affiliationResult;
  if (isErr(typeResult)) return typeResult;
  if (isErr(typesResult)) return typesResult;

  const affiliation = affiliationResult.data;
  const type = typeResult.data;
  const byCode = new Map(typesResult.data.map((row) => [row.code, row]));

  // The employment status, not the affiliation status. They are different
  // enums for a reason: an affiliation is ACTIVE or CLOSED, an employment is on
  // PROBATION or CONFIRMED or serving NOTICE_PERIOD, and every eligibility rule
  // in the policy is written against the second. Passing the first makes
  // everybody ineligible for everything, silently and plausibly.
  const [personResult, breakdownResult, statusResult, usage] = await Promise.all([
    getPerson(actor, affiliation.personId),
    describeWorkingDays(actor, affiliation.id, from, to),
    resolveStatusAsOf(actor, affiliation.id, from),
    summariseCareerUsage(affiliation.id, tx),
  ]);
  if (isErr(personResult)) return personResult;
  if (isErr(breakdownResult)) return breakdownResult;
  if (isErr(statusResult)) return statusResult;

  const careerUsage = new Map<string, { days: number; events: number }>();
  for (const row of usage.days) {
    if (row.chargedLeaveTypeId === null) continue;
    const code = typesResult.data.find((candidate) => candidate.id === row.chargedLeaveTypeId)?.code;
    if (code === undefined) continue;
    careerUsage.set(code, { days: num(row._sum.chargedDays), events: 0 });
  }
  for (const row of usage.events) {
    const code = typesResult.data.find((candidate) => candidate.id === row.leaveTypeId)?.code;
    if (code === undefined) continue;
    const existing = careerUsage.get(code) ?? { days: 0, events: 0 };
    careerUsage.set(code, { ...existing, events: row._count._all });
  }

  const asOf = from;
  const verdicts = evaluateEligibility(
    typesResult.data,
    {
      cadre: affiliation.cadre,
      employmentCategory: affiliation.employmentCategory,
      employmentStatus: statusResult.data.status,
      gender: personResult.data.gender ?? null,
      dateOfJoining: affiliation.startDate,
      careerUsage,
      // Working days served in the last year is the honest proxy the calendar
      // can answer; attendance arrives in Release 2.
      daysWorkedInLastYear: daysWorkedProxy(affiliation.startDate, asOf),
    },
    asOf,
  );
  const verdict = verdicts.find((candidate) => candidate.code === type.code);
  if (verdict === undefined || !verdict.eligible) {
    return err(
      ERROR_CODES.VALIDATION_FAILED,
      `${type.name} is not available to you: ${verdict?.reasons.join('; ') ?? 'you are not eligible for it'}.`,
    );
  }

  const classified = breakdownResult.data.days.map((day) => ({
    date: day.date,
    kind: day.kind,
    holidayName: day.holidayName,
  }));
  const calculation = calculateLeaveDays(
    type,
    classified,
    { isHalfDay: input.isHalfDay ?? false, ...(input.halfDaySession == null ? {} : { session: input.halfDaySession }) },
  );

  // Rule 4 and rule 5 in one plan: the first link is capped at what the type's
  // maximum stretch allows, and everything past it walks the fallback chain.
  const consecutive = applyConsecutiveLimit(type, calculation.chargeableDays, {
    authorityOverride: input.authorityOverride ?? false,
  });

  const chainResult = await getFallbackChain(actor, type.code, tx);
  if (isErr(chainResult)) return chainResult;

  const year = yearOf(from);
  const balances = new Map<string, number>();
  for (const code of chainResult.data) {
    const link = byCode.get(code);
    if (link === undefined || !link.deductsFromBalance) continue;
    balances.set(code, await getAvailableDays(affiliation.id, link.id, year, tx));
  }

  const steps = toOverflowChain(
    chainResult.data.map((code) => ({
      code,
      deductsFromBalance: byCode.get(code)?.deductsFromBalance ?? false,
    })),
    balances,
  );
  const head = steps[0];
  const cappedSteps =
    head === undefined
      ? steps
      : [
          {
            code: head.code,
            available:
              head.available === null
                ? consecutive.withinLimit
                : Math.min(head.available, consecutive.withinLimit),
          },
          ...steps.slice(1),
        ];

  const overflow = resolveOverflow(calculation.chargeableDays, cappedSteps);
  const allocated = allocateDaysToPlan(
    calculation.days.map((day) => ({
      date: day.date,
      dayType: day.dayType,
      chargedDays: day.chargedDays,
      holidayName: day.holidayName,
    })),
    overflow,
  );

  const neighbourRows = await findNeighbouringLeave(affiliation.id, from, to, excludeApplicationId, tx);
  const matrixResult = await getCombinationMatrix(actor, tx);
  const matrix = isErr(matrixResult) ? null : matrixResult.data;
  const neighbours = neighbourRows.map((row) => {
    const cell = matrix?.cells.find(
      (candidate) => candidate.aCode === type.code && candidate.bCode === row.leaveType.code,
    );
    return {
      leaveTypeCode: row.leaveType.code,
      fromDate: row.fromDate,
      toDate: row.toDate,
      combinationAllowed: cell?.isAllowed ?? true,
      note: cell?.note ?? null,
    };
  });

  const reliever = await describeReliever(actor, input.relieverAffiliationId ?? null, affiliation.id, from, to, tx);

  const validation = validateApplication(
    type,
    {
      fromDate: from,
      toDate: to,
      isHalfDay: input.isHalfDay ?? false,
      reason: input.reason ?? null,
      isEmergency: input.isEmergency ?? false,
      emergencyReason: input.emergencyReason ?? null,
      documentId: input.documentId ?? null,
      relieverAffiliationId: input.relieverAffiliationId ?? null,
      justification: input.justification ?? null,
      authorityOverride: input.authorityOverride ?? false,
    },
    {
      today: toCalendarDay(new Date()),
      calculation,
      overflow,
      neighbours,
      requiresJustification: verdict.requiresJustification,
      ...(reliever === null ? {} : { reliever }),
    },
  );

  const quota = await quotaFor(actor, type, affiliation.id, from, to, tx);
  const balanceBefore = balances.get(type.code) ?? 0;
  const ownSegment = overflow.segments.find((segment) => segment.code === type.code)?.days ?? 0;

  return ok({
    preview: {
      leaveTypeCode: type.code,
      leaveTypeName: type.name,
      calendarDays: calculation.calendarDays,
      chargeableDays: calculation.chargeableDays,
      excludedHolidays: calculation.excludedHolidays,
      excludedWeeklyOffs: calculation.excludedWeeklyOffs,
      days: allocated,
      overflow,
      overflowDescription: describeOverflowPlan(overflow),
      consecutive,
      balanceBefore,
      balanceAfter: round(balanceBefore - ownSegment),
      problems: validation.problems,
      warnings: quota?.warning == null ? validation.warnings : [
        ...validation.warnings,
        { rule: 'VACATION_QUOTA', clause: 'Policy 3.4(f)', message: quota.warning, severity: 'WARN' as const },
      ],
      ok: validation.ok,
      requiresJustification: verdict.requiresJustification,
      quota,
    },
    type,
    validation,
  });
}

/**
 * Days worked in the preceding twelve months, approximated from service.
 *
 * Maternity leave asks for a hundred and sixty (rule 1). Attendance arrives in
 * Release 2, so until then the honest answer is derived from how long they have
 * been employed rather than invented: somebody in their first six months has
 * not worked a hundred and sixty days, and somebody past a year has.
 */
function daysWorkedProxy(dateOfJoining: Date, asOf: Date): number {
  const served = Math.max(
    Math.floor((toCalendarDay(asOf).getTime() - toCalendarDay(dateOfJoining).getTime()) / 86_400_000),
    0,
  );
  // Six working days a week (ASM-02), less the alternate Saturdays off.
  return Math.floor(Math.min(served, 365) * (5.5 / 7));
}

async function describeReliever(
  actor: Actor,
  relieverAffiliationId: string | null,
  applicantAffiliationId: string,
  from: Date,
  to: Date,
  tx?: Tx,
): Promise<{ exists: boolean; isSelf: boolean; isActive: boolean; isOnLeave: boolean } | null> {
  if (relieverAffiliationId === null) return null;

  const result = await getAffiliation(actor, relieverAffiliationId);
  if (isErr(result)) return { exists: false, isSelf: false, isActive: false, isOnLeave: false };

  const busy = await findLeaveInWindow([relieverAffiliationId], from, to, tx);
  return {
    exists: true,
    isSelf: relieverAffiliationId === applicantAffiliationId,
    isActive: result.data.endDate === null || toCalendarDay(result.data.endDate).getTime() >= to.getTime(),
    isOnLeave: busy.length > 0,
  };
}

/** Rule 17, for a type that asks for one. Every other type gets null. */
async function quotaFor(
  actor: Actor,
  type: LeaveTypeConfig,
  affiliationId: string,
  from: Date,
  to: Date,
  tx?: Tx,
): Promise<QuotaResult | null> {
  if (type.minPresenceRatio === null) return null;

  const assignment = await resolveAssignmentAsOf(actor, affiliationId, from);
  const orgUnitId = isErr(assignment) ? null : assignment.data?.orgUnitId;
  if (orgUnitId === null || orgUnitId === undefined) return null;

  const colleagues = await searchAffiliations(actor, { orgUnitId, cadre: 'TEACHING', pageSize: 500 });
  if (isErr(colleagues)) return null;

  const ids = colleagues.data.data.map((row) => row.id);
  const away = await findLeaveInWindow(
    ids.filter((id) => id !== affiliationId),
    from,
    to,
    tx,
  );

  return checkVacationQuota(
    {
      teachingHeadcount: ids.length,
      alreadyAway: new Set(away.map((row) => row.affiliationId)).size,
      wouldAdd: 1,
    },
    type.minPresenceRatio,
  );
}

// ---------------------------------------------------------------------------
// Submitting
// ---------------------------------------------------------------------------

/**
 * Creates the application and sends it for approval.
 *
 * Everything the rules engine decided is written down: the per-day rows, the
 * overflow plan as it stood, the warnings the applicant saw. A year later the
 * question is never "what would the rules say now" but "what did they say
 * then", and configuration moves.
 */
export async function submitApplication(
  actor: Actor,
  input: ApplyInput,
): Promise<Result<LeaveApplicationView>> {
  const onBehalf = input.affiliationId !== (await ownAffiliationId(actor));
  const allowed = requirePermission(
    actor,
    onBehalf ? PERMISSIONS.LEAVE_APPLY_ON_BEHALF : PERMISSIONS.LEAVE_APPLY,
  );
  if (isErr(allowed)) return allowed;

  // An applicant never exercises the authority's discretion for themselves.
  const gathered = await gather(actor, { ...input, authorityOverride: false }, null);
  if (isErr(gathered)) return gathered;

  const { preview, type } = gathered.data;
  if (!preview.ok) {
    return err(
      ERROR_CODES.VALIDATION_FAILED,
      'This application cannot be submitted yet.',
      preview.problems.map((problem) => ({ message: problem.message, clause: problem.clause })),
    );
  }

  if (type.approvalWorkflowCode === null) {
    return err(
      ERROR_CODES.CONFIGURATION_MISSING,
      `${type.name} has no approval workflow configured, so it cannot be submitted.`,
    );
  }

  const typesResult = await getLeaveTypes(actor, { includeInactive: true });
  if (isErr(typesResult)) return typesResult;
  const idByCode = new Map(typesResult.data.map((row) => [row.code, row.id]));

  const created = await withTransaction(async (tx) => {
    const application = await insertApplication(
      {
        affiliationId: input.affiliationId,
        leaveTypeId: type.id,
        fromDate: toCalendarDay(input.fromDate),
        toDate: toCalendarDay(input.toDate),
        isHalfDay: input.isHalfDay ?? false,
        halfDaySession: (input.halfDaySession ?? null) as never,
        totalDays: preview.calendarDays,
        workingDays: preview.chargeableDays,
        reason: input.reason ?? null,
        contactDuringLeave: input.contactDuringLeave ?? null,
        justification: input.justification ?? null,
        relieverAffiliationId: input.relieverAffiliationId ?? null,
        handoverNotes: input.handoverNotes ?? null,
        documentId: input.documentId ?? null,
        bondDocumentId: input.bondDocumentId ?? null,
        status: 'PENDING',
        overflowPlan: preview.overflow as never,
        isEmergency: input.isEmergency ?? false,
        emergencyReason: input.emergencyReason ?? null,
        externalAssignment: input.externalAssignment ?? false,
        parentApplicationId: input.parentApplicationId ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await writeDays(application.id, preview.days, idByCode, actor, tx);
    // Reserving is not a ledger transaction — it is the pending application
    // itself, which `reserved` is recomputed from.
    await refreshBalance(actor, input.affiliationId, yearOf(input.fromDate), tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_APPLICATION,
          entityId: application.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate({
            leaveType: type.code,
            fromDate: application.fromDate,
            toDate: application.toDate,
            workingDays: preview.chargeableDays,
            overflow: preview.overflowDescription,
          }),
        },
      ],
      tx,
    );

    return ok(application.id);
  });
  if (isErr(created)) return created;

  // Outside the transaction: approval routing reads designations, committees
  // and delegations, and holding a connection open across all of it is what
  // pushed the earlier phases past their transaction timeout.
  const submitted = await submitForApproval(actor, {
    workflowCode: type.approvalWorkflowCode,
    entityType: ENTITY_APPLICATION,
    entityId: created.data,
    requestedByAffiliationId: input.affiliationId,
    context: {
      leaveTypeCode: type.code,
      days: preview.chargeableDays,
      externalAssignment: input.externalAssignment ?? false,
    },
  });
  if (isErr(submitted)) return submitted;

  const linked = await withTransaction(async (tx) => {
    const row = await updateApplication(
      created.data,
      { approvalRequestId: submitted.data.id, updatedBy: actor.userAccountId },
      tx,
    );
    return ok(row);
  });
  if (isErr(linked)) return linked;

  return getApplication(actor, created.data);
}

async function writeDays(
  applicationId: string,
  days: readonly AllocatedDay[],
  idByCode: ReadonlyMap<string, string>,
  actor: Actor,
  tx: Tx,
): Promise<void> {
  await replaceApplicationDays(
    applicationId,
    days.map((day) => ({
      date: day.date,
      dayType: day.dayType as never,
      chargedLeaveTypeId: day.chargedToCode === null ? null : (idByCode.get(day.chargedToCode) ?? null),
      chargedDays: day.chargedDays,
      holidayName: day.holidayName,
      createdBy: actor.userAccountId,
      updatedBy: actor.userAccountId,
    })),
    tx,
  );
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/**
 * ASM-08 — the approving authority absorbs the days beyond the limit.
 *
 * Recorded as an act with a reason, and it changes the charge: the days that
 * were heading for leave without pay come back onto the requested type. Done
 * before the approval decision, so what the approver approves is what the
 * employee gets.
 */
export async function exerciseDiscretion(
  actor: Actor,
  applicationId: string,
  reason: string,
): Promise<Result<LeaveApplicationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_ACT);
  if (isErr(allowed)) return allowed;

  const row = await findApplicationById(applicationId);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such leave application.');
  if (row.status !== 'PENDING') {
    return err(ERROR_CODES.INVALID_STATE_TRANSITION, 'Discretion can only be exercised while the application is pending.');
  }
  if (reason.trim() === '') {
    return err(ERROR_CODES.VALIDATION_FAILED, 'Say why the limit is being exceeded.');
  }
  if (!row.leaveType.allowsAuthorityOverride) {
    return err(
      ERROR_CODES.VALIDATION_FAILED,
      `${row.leaveType.name} does not permit the approving authority to exceed its limit.`,
    );
  }

  const regathered = await gather(
    actor,
    {
      affiliationId: row.affiliationId,
      leaveTypeCode: row.leaveType.code,
      fromDate: row.fromDate,
      toDate: row.toDate,
      isHalfDay: row.isHalfDay,
      halfDaySession: row.halfDaySession as HalfDaySession | null,
      reason: row.reason,
      documentId: row.documentId,
      relieverAffiliationId: row.relieverAffiliationId,
      justification: row.justification,
      isEmergency: row.isEmergency,
      emergencyReason: row.emergencyReason,
      authorityOverride: true,
    },
    applicationId,
  );
  if (isErr(regathered)) return regathered;

  const typesResult = await getLeaveTypes(actor, { includeInactive: true });
  if (isErr(typesResult)) return typesResult;
  const idByCode = new Map(typesResult.data.map((type) => [type.code, type.id]));

  const updated = await withTransaction(async (tx) => {
    const before = { authorityOverride: row.authorityOverride, overflow: row.overflowPlan };
    const after = await updateApplication(
      applicationId,
      {
        authorityOverride: true,
        authorityOverrideReason: reason.trim(),
        overflowPlan: regathered.data.preview.overflow as never,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await writeDays(applicationId, regathered.data.preview.days, idByCode, actor, tx);
    await refreshBalance(actor, row.affiliationId, yearOf(row.fromDate), tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_APPLICATION,
          entityId: applicationId,
          action: 'UPDATE',
          changedFields: diffFields(before, {
            authorityOverride: true,
            overflow: regathered.data.preview.overflowDescription,
          }),
        },
      ],
      tx,
    );
    return ok(after);
  });
  if (isErr(updated)) return updated;

  return getApplication(actor, applicationId);
}

/**
 * The approval engine's verdict, arriving as an event.
 *
 * business/leave subscribes rather than platform/approval calling it: the
 * engine knows nothing about what it is approving, which is what lets
 * lifecycle, recruitment and performance reuse it unchanged.
 */
export async function applyApprovalDecision(
  actor: Actor,
  approvalRequestId: string,
  decision: 'APPROVED' | 'REJECTED' | 'RETURNED',
): Promise<Result<LeaveApplicationView | null>> {
  const row = await findApplicationByApprovalRequest(approvalRequestId);
  if (row === null) return ok(null);
  if (row.status !== 'PENDING') return ok(toView(row));

  const applied = await withTransaction(async (tx) => {
    await updateApplication(row.id, { status: decision as never, updatedBy: actor.userAccountId }, tx);

    if (decision === 'APPROVED') {
      // One debit per charged type. A five-day casual leave that overflowed
      // produces two rows, and the employee can see both.
      const byType = new Map<string, number>();
      for (const day of row.days) {
        if (day.chargedLeaveTypeId === null || num(day.chargedDays) <= 0) continue;
        byType.set(day.chargedLeaveTypeId, round((byType.get(day.chargedLeaveTypeId) ?? 0) + num(day.chargedDays)));
      }

      const entries = [...byType.entries()]
        .filter(([leaveTypeId]) => leaveTypeId !== '')
        .map(([leaveTypeId, days]) => ({
          affiliationId: row.affiliationId,
          leaveTypeId,
          year: yearOf(row.fromDate),
          transactionDate: row.fromDate,
          transactionType: 'DEBIT' as const,
          days: -days,
          referenceType: REFERENCE_TYPE,
          referenceId: row.id,
          reason: `${row.leaveType.name} ${row.fromDate.toISOString().slice(0, 10)} to ${row.toDate.toISOString().slice(0, 10)}`,
        }));

      const appended = await appendToLedger(actor, entries, tx);
      if (isErr(appended)) return appended;
    }

    await refreshBalance(actor, row.affiliationId, yearOf(row.fromDate), tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_APPLICATION,
          entityId: row.id,
          action: 'UPDATE',
          changedFields: diffFields({ status: row.status }, { status: decision }),
        },
      ],
      tx,
    );
    return ok(row.id);
  });
  if (isErr(applied)) return applied;

  if (decision === 'APPROVED') {
    await events.publish(
      'leave.application.approved',
      { applicationId: row.id, affiliationId: row.affiliationId },
      { actorAffiliationId: actor.affiliationId },
    );
  }

  const refreshed = await findApplicationById(row.id);
  return ok(refreshed === null ? null : toView(refreshed));
}

/**
 * Cancels an application, refunding the ledger where it was approved.
 *
 * The original debit is never deleted. A REVERSAL row appears beside it, and
 * both are in the ledger the employee reads — "why did my balance go down and
 * then up again" is a question with an answer.
 */
export async function cancelApplication(
  actor: Actor,
  applicationId: string,
  reason: string,
): Promise<Result<LeaveApplicationView>> {
  const row = await findApplicationById(applicationId);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such leave application.');

  const isOwn = row.affiliationId === (await ownAffiliationId(actor));
  const allowed = requirePermission(actor, isOwn ? PERMISSIONS.LEAVE_APPLY : PERMISSIONS.LEAVE_CANCEL_ANY);
  if (isErr(allowed)) return allowed;

  if (!['PENDING', 'APPROVED'].includes(row.status)) {
    return err(ERROR_CODES.INVALID_STATE_TRANSITION, `A ${row.status.toLowerCase()} application cannot be cancelled.`);
  }
  if (reason.trim() === '') {
    return err(ERROR_CODES.VALIDATION_FAILED, 'Cancelling an application needs a reason.');
  }

  // An applicant pulling back their own pending request has withdrawn it, not
  // cancelled it — the distinction matters to the approver's inbox.
  const status = row.status === 'PENDING' && isOwn ? 'WITHDRAWN' : 'CANCELLED';

  const done = await withTransaction(async (tx) => {
    await updateApplication(
      applicationId,
      {
        status: status as never,
        cancelledBy: actor.userAccountId,
        cancellationReason: reason.trim(),
        cancelledAt: new Date(),
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    if (row.status === 'APPROVED') {
      const byType = new Map<string, number>();
      for (const day of row.days) {
        if (day.chargedLeaveTypeId === null || num(day.chargedDays) <= 0) continue;
        byType.set(day.chargedLeaveTypeId, round((byType.get(day.chargedLeaveTypeId) ?? 0) + num(day.chargedDays)));
      }

      const appended = await appendToLedger(
        actor,
        [...byType.entries()].map(([leaveTypeId, days]) => ({
          affiliationId: row.affiliationId,
          leaveTypeId,
          year: yearOf(row.fromDate),
          transactionDate: new Date(),
          transactionType: 'REVERSAL' as const,
          days,
          referenceType: REFERENCE_TYPE,
          referenceId: row.id,
          reason: `Cancelled: ${reason.trim()}`,
        })),
        tx,
      );
      if (isErr(appended)) return appended;
    }

    await refreshBalance(actor, row.affiliationId, yearOf(row.fromDate), tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_APPLICATION,
          entityId: applicationId,
          action: 'UPDATE',
          changedFields: diffFields({ status: row.status }, { status, cancellationReason: reason.trim() }),
        },
      ],
      tx,
    );
    return ok(applicationId);
  });
  if (isErr(done)) return done;

  return getApplication(actor, applicationId);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

async function ownAffiliationId(actor: Actor): Promise<string | null> {
  if (actor.personId === null) return null;
  const result = await getActiveAffiliationsForPerson(actor, actor.personId);
  if (isErr(result)) return null;
  return result.data[0]?.id ?? null;
}

export async function getApplication(
  actor: Actor,
  applicationId: string,
): Promise<Result<LeaveApplicationView>> {
  const row = await findApplicationById(applicationId);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such leave application.');

  const isOwn = row.affiliationId === (await ownAffiliationId(actor));
  if (!isOwn) {
    const allowed = requirePermission(actor, PERMISSIONS.LEAVE_READ_ALL);
    if (isErr(allowed)) return allowed;
  }

  const typesResult = await getLeaveTypes(actor, { includeInactive: true });
  const codeById = isErr(typesResult)
    ? new Map<string, string>()
    : new Map(typesResult.data.map((type) => [type.id, type.code]));

  const view = toView(row);
  return ok({
    ...view,
    days: row.days.map((day) => ({
      date: day.date,
      dayType: day.dayType as LeaveApplicationDayView['dayType'],
      chargedDays: num(day.chargedDays),
      chargedToCode: day.chargedLeaveTypeId === null ? null : (codeById.get(day.chargedLeaveTypeId) ?? null),
      holidayName: day.holidayName,
    })),
  });
}

export interface LeaveSearchInput {
  readonly affiliationId?: string;
  readonly status?: LeaveApplicationStatus;
  readonly leaveTypeId?: string;
  readonly from?: Date;
  readonly to?: Date;
  readonly pageSize?: number;
}

/**
 * The leave list, scoped in the query.
 *
 * Without `leave.application.read_all` this only ever returns the caller's own,
 * and it does so by filtering in the query rather than after: a count that
 * leaked would be as much of a breach as a row that did.
 */
export async function searchLeave(
  actor: Actor,
  input: LeaveSearchInput = {},
): Promise<Result<readonly LeaveApplicationView[]>> {
  const own = await ownAffiliationId(actor);
  const canReadAll = actor.permissions.has(PERMISSIONS.LEAVE_READ_ALL);

  if (!canReadAll) {
    if (own === null) return ok([]);
    if (input.affiliationId !== undefined && input.affiliationId !== own) {
      return err(ERROR_CODES.PERMISSION_DENIED, 'You may only see your own leave.');
    }
  }

  const rows = await searchApplications(
    {
      ...(canReadAll
        ? input.affiliationId === undefined
          ? {}
          : { affiliationId: input.affiliationId }
        : { affiliationId: own as string }),
      ...(input.status === undefined ? {} : { status: input.status }),
      ...(input.leaveTypeId === undefined ? {} : { leaveTypeId: input.leaveTypeId }),
      ...(input.from === undefined ? {} : { toDate: { gte: toCalendarDay(input.from) } }),
      ...(input.to === undefined ? {} : { fromDate: { lte: toCalendarDay(input.to) } }),
    },
    input.pageSize ?? 100,
  );

  return ok(rows.map(toView));
}

export interface ApproverContext {
  readonly application: LeaveApplicationView;
  readonly applicantName: string;
  readonly balances: readonly { readonly code: string; readonly available: number }[];
  readonly historyTwelveMonths: readonly LeaveApplicationView[];
  readonly othersAwayInWindow: readonly {
    readonly affiliationId: string;
    readonly name: string;
    readonly leaveTypeCode: string;
    readonly fromDate: Date;
    readonly toDate: Date;
  }[];
  readonly warnings: readonly ValidationProblem[];
  readonly discretionAvailable: boolean;
}

/**
 * Everything the approve screen shows.
 *
 * The department's other absences are the part that changes decisions. An
 * approver who can see that three colleagues are already away that week makes a
 * different call from one looking at a single request in isolation.
 */
export async function getApproverContext(
  actor: Actor,
  applicationId: string,
): Promise<Result<ApproverContext>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_READ_ALL);
  if (isErr(allowed)) return allowed;

  const applicationResult = await getApplication(actor, applicationId);
  if (isErr(applicationResult)) return applicationResult;
  const application = applicationResult.data;

  const affiliationResult = await getAffiliation(actor, application.affiliationId);
  if (isErr(affiliationResult)) return affiliationResult;

  const [personResult, assignment] = await Promise.all([
    getPerson(actor, affiliationResult.data.personId),
    resolveAssignmentAsOf(actor, application.affiliationId, application.fromDate),
  ]);

  const twelveMonthsAgo = new Date(application.fromDate.getTime() - 365 * 86_400_000);
  const history = await searchApplications(
    {
      affiliationId: application.affiliationId,
      fromDate: { gte: twelveMonthsAgo },
      id: { not: applicationId },
    },
    50,
  );

  const orgUnitId = isErr(assignment) ? null : (assignment.data?.orgUnitId ?? null);
  let othersAway: ApproverContext['othersAwayInWindow'] = [];
  if (orgUnitId !== null) {
    const colleagues = await searchAffiliations(actor, { orgUnitId, pageSize: 500 });
    if (!isErr(colleagues)) {
      const ids = colleagues.data.data.map((row) => row.id).filter((id) => id !== application.affiliationId);
      const away = await findLeaveInWindow(ids, application.fromDate, application.toDate);
      const byAffiliation = new Map(colleagues.data.data.map((row) => [row.id, row.personId]));
      const names = await getPersonSummaries(
        actor,
        away.map((row) => byAffiliation.get(row.affiliationId)).filter((id): id is string => id !== undefined),
      );
      const nameById = isErr(names)
        ? new Map<string, string>()
        : new Map(names.data.map((person) => [person.id, person.displayName]));

      othersAway = away.map((row) => ({
        affiliationId: row.affiliationId,
        name: nameById.get(byAffiliation.get(row.affiliationId) ?? '__none__') ?? 'A colleague',
        leaveTypeCode: row.leaveType.code,
        fromDate: row.fromDate,
        toDate: row.toDate,
      }));
    }
  }

  // Re-derive the warnings against today's configuration and balances: the
  // approver is deciding now, not at the moment the applicant pressed submit.
  const regathered = await gather(
    actor,
    {
      affiliationId: application.affiliationId,
      leaveTypeCode: application.leaveTypeCode,
      fromDate: application.fromDate,
      toDate: application.toDate,
      isHalfDay: application.isHalfDay,
      halfDaySession: application.halfDaySession,
      reason: application.reason,
      documentId: application.documentId,
      relieverAffiliationId: application.relieverAffiliationId,
      justification: application.justification,
      isEmergency: application.isEmergency,
      emergencyReason: application.emergencyReason,
      authorityOverride: application.authorityOverride,
    },
    applicationId,
  );

  return ok({
    application,
    applicantName: isErr(personResult) ? 'The applicant' : personResult.data.displayName,
    balances: isErr(regathered)
      ? []
      : [{ code: application.leaveTypeCode, available: regathered.data.preview.balanceBefore }],
    historyTwelveMonths: history.map(toView),
    othersAwayInWindow: othersAway,
    warnings: isErr(regathered) ? [] : regathered.data.preview.warnings,
    discretionAvailable:
      !isErr(regathered) &&
      regathered.data.preview.consecutive.overrideAvailable &&
      regathered.data.preview.consecutive.exceeded &&
      !application.authorityOverride,
  });
}
