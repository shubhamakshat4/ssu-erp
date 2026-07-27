import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

// ---------------------------------------------------------------------------
// Legal entity
// ---------------------------------------------------------------------------

export async function listLegalEntities(tx?: Tx) {
  return handle(tx).legalEntity.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } });
}

export async function findLegalEntity(id: string, tx?: Tx) {
  return handle(tx).legalEntity.findFirst({ where: { id, deletedAt: null } });
}

export async function insertLegalEntity(data: Prisma.LegalEntityUncheckedCreateInput, tx?: Tx) {
  return handle(tx).legalEntity.create({ data });
}

// ---------------------------------------------------------------------------
// Org unit
// ---------------------------------------------------------------------------

export async function findOrgUnit(id: string, tx?: Tx) {
  return handle(tx).orgUnit.findFirst({ where: { id, deletedAt: null } });
}

export async function findOrgUnitByCode(legalEntityId: string, code: string, tx?: Tx) {
  return handle(tx).orgUnit.findFirst({ where: { legalEntityId, code, deletedAt: null } });
}

export interface OrgUnitFilters {
  readonly legalEntityId?: string;
  readonly includeInactive?: boolean;
}

export async function listOrgUnits(filters: OrgUnitFilters = {}, tx?: Tx) {
  const where: Prisma.OrgUnitWhereInput = { deletedAt: null };
  if (filters.legalEntityId !== undefined) where.legalEntityId = filters.legalEntityId;
  if (filters.includeInactive !== true) where.status = 'ACTIVE';

  return handle(tx).orgUnit.findMany({ where, orderBy: [{ type: 'asc' }, { name: 'asc' }] });
}

export async function insertOrgUnit(data: Prisma.OrgUnitUncheckedCreateInput, tx?: Tx) {
  return handle(tx).orgUnit.create({ data });
}

export async function updateOrgUnit(id: string, data: Prisma.OrgUnitUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).orgUnit.update({ where: { id }, data });
}

export async function countActiveChildren(id: string, tx?: Tx) {
  return handle(tx).orgUnit.count({ where: { parentId: id, status: 'ACTIVE', deletedAt: null } });
}

/**
 * Every unit at or below `id`, including itself.
 *
 * A recursive CTE rather than loading the whole tree: org-scoped visibility
 * calls this on every list query a scoped user runs, and the scope has to be
 * applied *inside* the query, not by filtering rows afterwards.
 *
 * The CYCLE clause is not optional. A cycle that reached the database despite
 * the domain rules would otherwise hang the query rather than return a wrong
 * answer, and a hung query takes the connection pool with it.
 */
export async function selectDescendantIds(id: string, tx?: Tx): Promise<string[]> {
  const rows = await handle(tx).$queryRaw<{ id: string }[]>`
    WITH RECURSIVE subtree AS (
      SELECT "id" FROM "org_unit" WHERE "id" = ${id}::uuid AND "deleted_at" IS NULL
      UNION
      SELECT child."id"
        FROM "org_unit" child
        JOIN subtree ON child."parent_id" = subtree."id"
       WHERE child."deleted_at" IS NULL
    ) CYCLE "id" SET is_cycle USING path
    SELECT "id"::text FROM subtree
  `;
  return rows.map((row) => row.id);
}

/** Every unit above `id`, nearest first. Used for approval escalation. */
export async function selectAncestorIds(id: string, tx?: Tx): Promise<string[]> {
  const rows = await handle(tx).$queryRaw<{ id: string; depth: number }[]>`
    WITH RECURSIVE chain AS (
      SELECT "id", "parent_id", 0 AS depth
        FROM "org_unit"
       WHERE "id" = ${id}::uuid AND "deleted_at" IS NULL
      UNION
      SELECT parent."id", parent."parent_id", chain.depth + 1
        FROM "org_unit" parent
        JOIN chain ON chain."parent_id" = parent."id"
       WHERE parent."deleted_at" IS NULL
    ) CYCLE "id" SET is_cycle USING path
    SELECT "id"::text, depth FROM chain WHERE depth > 0 ORDER BY depth
  `;
  return rows.map((row) => row.id);
}

// ---------------------------------------------------------------------------
// Org unit history
// ---------------------------------------------------------------------------

export async function listOrgUnitHistory(orgUnitId: string, tx?: Tx) {
  return handle(tx).orgUnitHistory.findMany({
    where: { orgUnitId, deletedAt: null },
    orderBy: { effectiveFrom: 'desc' },
  });
}

/** History for many units at once, so the as-of tree is one query rather than N. */
export async function listOrgUnitHistoryAsOf(orgUnitIds: readonly string[], asOf: Date, tx?: Tx) {
  if (orgUnitIds.length === 0) return [];
  return handle(tx).orgUnitHistory.findMany({
    where: {
      orgUnitId: { in: [...orgUnitIds] },
      deletedAt: null,
      effectiveFrom: { lte: asOf },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}

export async function insertOrgUnitHistory(data: Prisma.OrgUnitHistoryUncheckedCreateInput, tx?: Tx) {
  return handle(tx).orgUnitHistory.create({ data });
}

export async function closeOrgUnitHistory(id: string, effectiveTo: Date, updatedBy: string | null, tx?: Tx) {
  // Closes the period only. Whatever the unit was called during it stays.
  return handle(tx).orgUnitHistory.update({ where: { id }, data: { effectiveTo, updatedBy } });
}

// ---------------------------------------------------------------------------
// Designation, grade, cost centre, location
// ---------------------------------------------------------------------------

export async function listDesignations(includeInactive = false, tx?: Tx) {
  return handle(tx).designation.findMany({
    where: { deletedAt: null, ...(includeInactive ? {} : { status: 'ACTIVE' }) },
    orderBy: [{ cadre: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export async function findDesignation(id: string, tx?: Tx) {
  return handle(tx).designation.findFirst({ where: { id, deletedAt: null } });
}

export async function insertDesignation(data: Prisma.DesignationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).designation.create({ data });
}

export async function updateDesignation(id: string, data: Prisma.DesignationUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).designation.update({ where: { id }, data });
}

export async function listGrades(includeInactive = false, tx?: Tx) {
  return handle(tx).grade.findMany({
    where: { deletedAt: null, ...(includeInactive ? {} : { status: 'ACTIVE' }) },
    orderBy: [{ level: 'desc' }, { name: 'asc' }],
  });
}

export async function insertGrade(data: Prisma.GradeUncheckedCreateInput, tx?: Tx) {
  return handle(tx).grade.create({ data });
}

export async function updateGrade(id: string, data: Prisma.GradeUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).grade.update({ where: { id }, data });
}

export async function listCostCenters(includeInactive = false, tx?: Tx) {
  return handle(tx).costCenter.findMany({
    where: { deletedAt: null, ...(includeInactive ? {} : { status: 'ACTIVE' }) },
    orderBy: { name: 'asc' },
  });
}

export async function insertCostCenter(data: Prisma.CostCenterUncheckedCreateInput, tx?: Tx) {
  return handle(tx).costCenter.create({ data });
}

export async function listLocations(includeInactive = false, tx?: Tx) {
  return handle(tx).location.findMany({
    where: { deletedAt: null, ...(includeInactive ? {} : { status: 'ACTIVE' }) },
    orderBy: [{ type: 'asc' }, { name: 'asc' }],
  });
}

export async function insertLocation(data: Prisma.LocationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).location.create({ data });
}

export async function updateLocation(id: string, data: Prisma.LocationUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).location.update({ where: { id }, data });
}
