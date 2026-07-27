import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

const withEligibility = {
  eligibility: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.LeaveTypeInclude;

export async function findLeaveTypes(includeInactive: boolean, tx?: Tx) {
  return handle(tx).leaveType.findMany({
    where: { deletedAt: null, ...(includeInactive ? {} : { status: 'ACTIVE' }) },
    include: withEligibility,
    orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
  });
}

export async function findLeaveTypeById(id: string, tx?: Tx) {
  return handle(tx).leaveType.findFirst({ where: { id, deletedAt: null }, include: withEligibility });
}

export async function findLeaveTypeByCode(code: string, tx?: Tx) {
  return handle(tx).leaveType.findFirst({ where: { code, deletedAt: null }, include: withEligibility });
}

export async function insertLeaveType(data: Prisma.LeaveTypeUncheckedCreateInput, tx?: Tx) {
  return handle(tx).leaveType.create({ data, include: withEligibility });
}

export async function updateLeaveType(id: string, data: Prisma.LeaveTypeUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).leaveType.update({ where: { id }, data, include: withEligibility });
}

/**
 * Eligibility rules are replaced wholesale rather than diffed.
 *
 * Nothing references a rule by id — it is a predicate, not a record — so
 * matching old rows to new ones would be effort spent producing a diff nobody
 * reads. The audit entry carries the before and after in full.
 */
export async function replaceEligibility(
  leaveTypeId: string,
  rules: readonly Omit<Prisma.LeaveTypeEligibilityUncheckedCreateInput, 'leaveTypeId'>[],
  tx?: Tx,
) {
  const db = handle(tx);
  await db.leaveTypeEligibility.updateMany({
    where: { leaveTypeId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  for (const rule of rules) {
    await db.leaveTypeEligibility.create({ data: { ...rule, leaveTypeId } });
  }
}

export async function findCombinations(tx?: Tx) {
  return handle(tx).leaveTypeCombination.findMany({ where: { deletedAt: null } });
}

export async function findCombination(aId: string, bId: string, tx?: Tx) {
  return handle(tx).leaveTypeCombination.findFirst({
    where: { leaveTypeAId: aId, leaveTypeBId: bId, deletedAt: null },
  });
}

export async function upsertCombination(
  aId: string,
  bId: string,
  isAllowed: boolean,
  note: string | null,
  actorId: string | null,
  tx?: Tx,
) {
  return handle(tx).leaveTypeCombination.upsert({
    where: { leaveTypeAId_leaveTypeBId: { leaveTypeAId: aId, leaveTypeBId: bId } },
    create: {
      leaveTypeAId: aId,
      leaveTypeBId: bId,
      isAllowed,
      note,
      createdBy: actorId,
      updatedBy: actorId,
    },
    update: { isAllowed, note, deletedAt: null, updatedBy: actorId },
  });
}
