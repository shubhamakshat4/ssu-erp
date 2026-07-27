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
