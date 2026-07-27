import type { Prisma } from '@prisma/client';

import { DEFAULT_PAGE_SIZE } from '@/lib/result';
import { handle, type Tx } from '@/lib/unit-of-work';

export interface AffiliationFilters {
  readonly personId?: string;
  readonly cadre?: 'TEACHING' | 'NON_TEACHING';
  readonly employmentCategory?: Prisma.AffiliationWhereInput['employmentCategory'];
  readonly status?: 'ACTIVE' | 'ON_NOTICE' | 'SEPARATED' | 'SUSPENDED';
  /** Filters on the assignment in effect today. Phase 2 turns this into a picker. */
  readonly orgUnitId?: string;
  readonly page?: number;
  readonly pageSize?: number;
  /**
   * Org scoping. Absent means unrestricted; an empty array means nothing, and
   * the two must not be confused.
   */
  readonly restrictToPersonIds?: readonly string[];
}

export async function findAffiliationById(id: string, tx?: Tx) {
  return handle(tx).affiliation.findFirst({ where: { id, deletedAt: null } });
}

export async function listAffiliationsForPerson(personId: string, tx?: Tx) {
  return handle(tx).affiliation.findMany({
    where: { personId, deletedAt: null },
    orderBy: [{ startDate: 'desc' }],
  });
}

export async function listAffiliations(filters: AffiliationFilters, tx?: Tx) {
  const db = handle(tx);
  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = filters.pageSize ?? DEFAULT_PAGE_SIZE;

  const where: Prisma.AffiliationWhereInput = { deletedAt: null };
  if (filters.personId !== undefined) where.personId = filters.personId;
  if (filters.cadre !== undefined) where.cadre = filters.cadre;
  if (filters.employmentCategory !== undefined) where.employmentCategory = filters.employmentCategory;
  if (filters.status !== undefined) where.status = filters.status;
  if (filters.restrictToPersonIds !== undefined) where.personId = { in: [...filters.restrictToPersonIds] };

  if (filters.orgUnitId !== undefined) {
    // Scoped to the assignment in effect today. `some` keeps the filter inside
    // the query rather than fetching and discarding rows afterwards.
    where.assignments = {
      some: {
        deletedAt: null,
        orgUnitId: filters.orgUnitId,
        effectiveFrom: { lte: new Date() },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
    };
  }

  const [rows, total] = await Promise.all([
    db.affiliation.findMany({
      where,
      orderBy: [{ startDate: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.affiliation.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}

export async function insertAffiliation(data: Prisma.AffiliationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).affiliation.create({ data });
}

export async function updateAffiliation(id: string, data: Prisma.AffiliationUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).affiliation.update({ where: { id }, data });
}

// ---------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------

export async function listAssignments(affiliationId: string, tx?: Tx) {
  return handle(tx).affiliationAssignment.findMany({
    where: { affiliationId, deletedAt: null },
    orderBy: [{ effectiveFrom: 'desc' }],
  });
}

export async function insertAssignment(data: Prisma.AffiliationAssignmentUncheckedCreateInput, tx?: Tx) {
  return handle(tx).affiliationAssignment.create({ data });
}

export async function closeAssignment(id: string, effectiveTo: Date, updatedBy: string | null, tx?: Tx) {
  // Closes the period only. The org unit, designation, grade and everything
  // else the row recorded stay exactly as they were (CLAUDE.md §4).
  return handle(tx).affiliationAssignment.update({
    where: { id },
    data: { effectiveTo, updatedBy },
  });
}

/**
 * How many active people sit in each org unit, as of a date.
 *
 * One grouped query rather than one per unit: the org tree asks for this for
 * every node it renders, and a university has hundreds of units.
 */
export async function countActiveAssignmentsByOrgUnit(
  orgUnitIds: readonly string[],
  asOf: Date,
  tx?: Tx,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (orgUnitIds.length === 0) return counts;

  const grouped = await handle(tx).affiliationAssignment.groupBy({
    by: ['orgUnitId'],
    where: {
      orgUnitId: { in: [...orgUnitIds] },
      deletedAt: null,
      effectiveFrom: { lte: asOf },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
      // Same-module relation filter: an assignment belonging to a separated
      // affiliation is history, not headcount.
      affiliation: { status: 'ACTIVE', deletedAt: null },
    },
    _count: { _all: true },
  });

  for (const row of grouped) {
    if (row.orgUnitId !== null) counts.set(row.orgUnitId, row._count._all);
  }

  return counts;
}

/** Resolves supervisors for a set of affiliations in one query, for chain walking. */
export async function findSupervisorsAsOf(affiliationIds: readonly string[], asOf: Date, tx?: Tx) {
  if (affiliationIds.length === 0) return [];
  return handle(tx).affiliationAssignment.findMany({
    where: {
      affiliationId: { in: [...affiliationIds] },
      assignmentType: 'PRIMARY',
      deletedAt: null,
      effectiveFrom: { lte: asOf },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
    },
    select: { affiliationId: true, reportsToAffiliationId: true, effectiveFrom: true },
    orderBy: { effectiveFrom: 'desc' },
  });
}

// ---------------------------------------------------------------------------
// Employment status history
// ---------------------------------------------------------------------------

export async function listStatusHistory(affiliationId: string, tx?: Tx) {
  return handle(tx).employmentStatusHistory.findMany({
    where: { affiliationId, deletedAt: null },
    orderBy: [{ effectiveFrom: 'desc' }],
  });
}

export async function insertStatusPeriod(data: Prisma.EmploymentStatusHistoryUncheckedCreateInput, tx?: Tx) {
  return handle(tx).employmentStatusHistory.create({ data });
}

export async function closeStatusPeriod(id: string, effectiveTo: Date, updatedBy: string | null, tx?: Tx) {
  return handle(tx).employmentStatusHistory.update({ where: { id }, data: { effectiveTo, updatedBy } });
}

/**
 * The people who hold an active assignment in any of these org units.
 *
 * Exists so platform/identity can apply an org scope inside its query without
 * knowing what an assignment is. Returns person ids because that is what the
 * caller filters on.
 */
export async function findPersonIdsInOrgUnits(
  orgUnitIds: readonly string[],
  asOf: Date,
  tx?: Tx,
): Promise<string[]> {
  if (orgUnitIds.length === 0) return [];

  const rows = await handle(tx).affiliationAssignment.findMany({
    where: {
      orgUnitId: { in: [...orgUnitIds] },
      deletedAt: null,
      effectiveFrom: { lte: asOf },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
      affiliation: { deletedAt: null, status: { not: 'SEPARATED' } },
    },
    select: { affiliation: { select: { personId: true } } },
    distinct: ['affiliationId'],
  });

  return [...new Set(rows.map((row) => row.affiliation.personId))];
}

/**
 * Active affiliations holding a designation on a date, with their org unit.
 *
 * One query. The approval router asks this for every request, and resolving it
 * by walking every affiliation's assignment history was an N+1 that exhausted
 * the connection pool against a remote database.
 */
export async function findAffiliationsHoldingDesignation(
  designationId: string,
  asOf: Date,
  tx?: Tx,
): Promise<{ affiliationId: string; orgUnitId: string | null }[]> {
  const rows = await handle(tx).affiliationAssignment.findMany({
    where: {
      designationId,
      assignmentType: 'PRIMARY',
      deletedAt: null,
      effectiveFrom: { lte: asOf },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
      affiliation: { status: 'ACTIVE', deletedAt: null },
    },
    select: { affiliationId: true, orgUnitId: true },
  });

  // Distinct by affiliation: an additional charge could match too.
  const seen = new Map<string, { affiliationId: string; orgUnitId: string | null }>();
  for (const row of rows) if (!seen.has(row.affiliationId)) seen.set(row.affiliationId, row);
  return [...seen.values()];
}

/** Active affiliations belonging to any of these people. One query. */
export async function findActiveAffiliationsForPeople(
  personIds: readonly string[],
  tx?: Tx,
): Promise<string[]> {
  if (personIds.length === 0) return [];
  const rows = await handle(tx).affiliation.findMany({
    where: { personId: { in: [...personIds] }, status: 'ACTIVE', deletedAt: null },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
