/**
 * The reports (PRD Phase 12).
 *
 * Every one of them respects org scoping, and does so the way Phase 3 requires:
 * the set of people the caller may see is resolved first, in the query, and
 * every aggregate is computed over that set. Filtering a finished report would
 * still leak the totals — a departmental figure that includes people the reader
 * cannot see is a disclosure even when no row is shown.
 *
 * Names and departments are resolved through their owning modules and joined in
 * memory. A report is exactly the place where a join across module tables would
 * be most tempting and most damaging.
 */
import { isErr, ok, type Result } from '@/lib/result';
import { getLeaveTypes } from '@/modules/business/leave/application/leave-config.service';
import {
  countByStatus,
  listApplicationsInWindow,
  listAwayOn,
  listBalancesFor,
  summariseAvailmentForRange,
} from '@/modules/business/leave/infrastructure/leave-report.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import {
  getPersonIdsInScope,
  resolveAssignmentAsOf,
  searchAffiliations,
  type Cadre,
} from '@/modules/platform/affiliation/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const round = (value: number): number => Math.round(value * 100) / 100;

export interface ReportSubject {
  readonly affiliationId: string;
  readonly personId: string;
  readonly name: string;
  readonly employeeNumber: string | null;
  readonly cadre: Cadre;
  readonly employmentCategory: string;
  readonly orgUnitId: string | null;
}

export interface ReportFilters {
  readonly year?: number;
  readonly orgUnitIds?: readonly string[];
  readonly cadre?: Cadre;
  readonly leaveTypeCode?: string;
}

/**
 * Everybody the caller may see, with the filters applied.
 *
 * The single choke point for scoping in this file. Every report starts here,
 * so there is one place to be right rather than four places to be wrong.
 */
async function subjectsFor(actor: Actor, filters: ReportFilters): Promise<readonly ReportSubject[]> {
  const inScope = await getPersonIdsInScope(actor);

  const affiliations = await searchAffiliations(actor, {
    status: 'ACTIVE',
    ...(filters.cadre === undefined ? {} : { cadre: filters.cadre }),
    pageSize: 1000,
  });
  if (isErr(affiliations)) return [];

  const rows = affiliations.data.data.filter(
    (row) => inScope === 'all' || inScope.includes(row.personId),
  );

  const names = await getPersonSummaries(
    actor,
    rows.map((row) => row.personId),
  );
  const nameById = isErr(names)
    ? new Map<string, string>()
    : new Map(names.data.map((person) => [person.id, person.displayName]));

  const subjects: ReportSubject[] = [];
  for (const row of rows) {
    // The org unit comes from the assignment in force today, not from the
    // affiliation: somebody transferred last month belongs to their new
    // department in this month's report and their old one in last month's.
    const assignment = await resolveAssignmentAsOf(actor, row.id, new Date());
    const orgUnitId = isErr(assignment) ? null : (assignment.data?.orgUnitId ?? null);

    if (
      filters.orgUnitIds !== undefined &&
      filters.orgUnitIds.length > 0 &&
      (orgUnitId === null || !filters.orgUnitIds.includes(orgUnitId))
    ) {
      continue;
    }

    subjects.push({
      affiliationId: row.id,
      personId: row.personId,
      name: nameById.get(row.personId) ?? row.employeeNumber ?? 'An employee',
      employeeNumber: row.employeeNumber,
      cadre: row.cadre,
      employmentCategory: row.employmentCategory,
      orgUnitId,
    });
  }

  return subjects;
}

// ---------------------------------------------------------------------------
// Leave balance report
// ---------------------------------------------------------------------------

export interface BalanceReportRow {
  readonly subject: ReportSubject;
  readonly balances: readonly {
    readonly leaveTypeCode: string;
    readonly leaveTypeName: string;
    readonly entitled: number;
    readonly availed: number;
    readonly available: number;
    readonly closing: number;
  }[];
}

export async function getBalanceReport(
  actor: Actor,
  filters: ReportFilters = {},
): Promise<Result<readonly BalanceReportRow[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_BALANCE_READ);
  if (isErr(allowed)) return allowed;

  const year = filters.year ?? new Date().getUTCFullYear();
  const subjects = await subjectsFor(actor, filters);
  if (subjects.length === 0) return ok([]);

  const typesResult = await getLeaveTypes(actor, { includeInactive: true });
  const wantedTypeId =
    filters.leaveTypeCode === undefined || isErr(typesResult)
      ? undefined
      : typesResult.data.find((type) => type.code === filters.leaveTypeCode)?.id;

  const balances = await listBalancesFor(
    subjects.map((subject) => subject.affiliationId),
    year,
    wantedTypeId,
  );

  const byAffiliation = new Map<string, BalanceReportRow['balances'][number][]>();
  for (const balance of balances) {
    const bucket = byAffiliation.get(balance.affiliationId) ?? [];
    const opening = num(balance.openingBalance);
    const credited = num(balance.credited);
    bucket.push({
      leaveTypeCode: balance.leaveType.code,
      leaveTypeName: balance.leaveType.name,
      entitled: round(opening + credited),
      availed: num(balance.availed),
      available: round(num(balance.closingBalance) - num(balance.reserved)),
      closing: num(balance.closingBalance),
    });
    byAffiliation.set(balance.affiliationId, bucket);
  }

  return ok(
    subjects.map((subject) => ({
      subject,
      balances: byAffiliation.get(subject.affiliationId) ?? [],
    })),
  );
}

// ---------------------------------------------------------------------------
// Leave register
// ---------------------------------------------------------------------------

export interface RegisterRow {
  readonly id: string;
  readonly affiliationId: string;
  readonly name: string;
  readonly orgUnitId: string | null;
  readonly leaveTypeCode: string;
  readonly leaveTypeName: string;
  readonly fromDate: Date;
  readonly toDate: Date;
  readonly workingDays: number;
  readonly status: string;
  readonly reason: string | null;
}

export async function getLeaveRegister(
  actor: Actor,
  input: ReportFilters & { from: Date; to: Date; status?: string },
): Promise<Result<readonly RegisterRow[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_READ_ALL);
  if (isErr(allowed)) return allowed;

  const subjects = await subjectsFor(actor, input);
  if (subjects.length === 0) return ok([]);

  const byAffiliation = new Map(subjects.map((subject) => [subject.affiliationId, subject]));
  const rows = await listApplicationsInWindow(
    {
      affiliationId: { in: subjects.map((subject) => subject.affiliationId) },
      fromDate: { lte: input.to },
      toDate: { gte: input.from },
      ...(input.status === undefined || input.status === '' ? {} : { status: input.status as never }),
    },
    500,
  );

  return ok(
    rows.map((row) => ({
      id: row.id,
      affiliationId: row.affiliationId,
      name: byAffiliation.get(row.affiliationId)?.name ?? 'An employee',
      orgUnitId: byAffiliation.get(row.affiliationId)?.orgUnitId ?? null,
      leaveTypeCode: row.leaveType.code,
      leaveTypeName: row.leaveType.name,
      fromDate: row.fromDate,
      toDate: row.toDate,
      workingDays: num(row.workingDays),
      status: row.status,
      reason: row.reason,
    })),
  );
}

// ---------------------------------------------------------------------------
// Leave trend
// ---------------------------------------------------------------------------

export interface TrendPoint {
  /** `2026-03`, so the chart can sort and label without re-deriving it. */
  readonly month: string;
  readonly byType: Readonly<Record<string, number>>;
  readonly total: number;
}

export async function getLeaveTrend(
  actor: Actor,
  input: ReportFilters & { from: Date; to: Date },
): Promise<Result<readonly TrendPoint[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_READ_ALL);
  if (isErr(allowed)) return allowed;

  const subjects = await subjectsFor(actor, input);
  if (subjects.length === 0) return ok([]);

  const typesResult = await getLeaveTypes(actor, { includeInactive: true });
  const codeById = isErr(typesResult)
    ? new Map<string, string>()
    : new Map(typesResult.data.map((type) => [type.id, type.code]));

  const days = await summariseAvailmentForRange(
    subjects.map((subject) => subject.affiliationId),
    input.from,
    input.to,
  );

  const months = new Map<string, Record<string, number>>();
  for (const day of days) {
    const key = `${String(day.date.getUTCFullYear())}-${String(day.date.getUTCMonth() + 1).padStart(2, '0')}`;
    const bucket = months.get(key) ?? {};
    const code = day.chargedLeaveTypeId === null ? 'OTHER' : (codeById.get(day.chargedLeaveTypeId) ?? 'OTHER');
    bucket[code] = round((bucket[code] ?? 0) + num(day.chargedDays));
    months.set(key, bucket);
  }

  return ok(
    [...months.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, byType]) => ({
        month,
        byType,
        total: round(Object.values(byType).reduce((sum, value) => sum + value, 0)),
      })),
  );
}

// ---------------------------------------------------------------------------
// Dashboard reads
// ---------------------------------------------------------------------------

export interface TeamSnapshot {
  readonly headcount: number;
  readonly awayToday: readonly {
    readonly affiliationId: string;
    readonly name: string;
    readonly leaveTypeCode: string;
    readonly toDate: Date;
  }[];
  readonly pendingApplications: number;
  readonly approvedThisMonth: number;
}

/**
 * What a manager or HR sees at a glance.
 *
 * Scoped like everything else here: "the team" is whoever the caller may see,
 * which for a HOD is their department and its descendants and for HR is the
 * university.
 */
export async function getTeamSnapshot(
  actor: Actor,
  filters: ReportFilters = {},
): Promise<Result<TeamSnapshot>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_READ_ALL);
  if (isErr(allowed)) return allowed;

  const subjects = await subjectsFor(actor, filters);
  const ids = subjects.map((subject) => subject.affiliationId);
  if (ids.length === 0) {
    return ok({ headcount: 0, awayToday: [], pendingApplications: 0, approvedThisMonth: 0 });
  }

  const today = new Date();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0));
  const byAffiliation = new Map(subjects.map((subject) => [subject.affiliationId, subject]));

  const [away, statuses, thisMonth] = await Promise.all([
    listAwayOn(ids, new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()))),
    countByStatus(ids),
    summariseAvailmentForRange(ids, monthStart, monthEnd),
  ]);

  return ok({
    headcount: subjects.length,
    awayToday: away.map((row) => ({
      affiliationId: row.affiliationId,
      name: byAffiliation.get(row.affiliationId)?.name ?? 'A colleague',
      leaveTypeCode: row.leaveType.code,
      toDate: row.toDate,
    })),
    pendingApplications: statuses.find((row) => row.status === 'PENDING')?._count._all ?? 0,
    approvedThisMonth: round(thisMonth.reduce((sum, day) => sum + num(day.chargedDays), 0)),
  });
}

/** Headcount split by cadre and category, for the HR and leadership dashboards. */
export async function getHeadcountBreakdown(
  actor: Actor,
  filters: ReportFilters = {},
): Promise<Result<{
  readonly total: number;
  readonly byCadre: Readonly<Record<string, number>>;
  readonly byCategory: Readonly<Record<string, number>>;
  readonly byOrgUnit: readonly { readonly orgUnitId: string; readonly count: number }[];
}>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_READ);
  if (isErr(allowed)) return allowed;

  const subjects = await subjectsFor(actor, filters);
  const byCadre: Record<string, number> = {};
  const byCategory: Record<string, number> = {};
  const byUnit = new Map<string, number>();

  for (const subject of subjects) {
    byCadre[subject.cadre] = (byCadre[subject.cadre] ?? 0) + 1;
    byCategory[subject.employmentCategory] = (byCategory[subject.employmentCategory] ?? 0) + 1;
    if (subject.orgUnitId !== null) byUnit.set(subject.orgUnitId, (byUnit.get(subject.orgUnitId) ?? 0) + 1);
  }

  return ok({
    total: subjects.length,
    byCadre,
    byCategory,
    byOrgUnit: [...byUnit.entries()]
      .map(([orgUnitId, count]) => ({ orgUnitId, count }))
      .sort((a, b) => b.count - a.count),
  });
}
