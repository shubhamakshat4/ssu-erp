import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

const withDays = {
  leaveType: true,
  days: { orderBy: { date: 'asc' } },
} satisfies Prisma.LeaveApplicationInclude;

export async function findApplicationById(id: string, tx?: Tx) {
  return handle(tx).leaveApplication.findFirst({ where: { id, deletedAt: null }, include: withDays });
}

export async function findApplicationByApprovalRequest(approvalRequestId: string, tx?: Tx) {
  return handle(tx).leaveApplication.findFirst({
    where: { approvalRequestId, deletedAt: null },
    include: withDays,
  });
}

export async function searchApplications(where: Prisma.LeaveApplicationWhereInput, take: number, tx?: Tx) {
  return handle(tx).leaveApplication.findMany({
    where: { ...where, deletedAt: null },
    include: withDays,
    orderBy: [{ fromDate: 'desc' }, { createdAt: 'desc' }],
    take,
  });
}

/**
 * Approved or pending leave that touches a date range.
 *
 * A day either side of the range, because the combination rule treats leave
 * that starts the morning after another ends as a combination — which is
 * exactly how a prohibited pair gets taken.
 */
export async function findNeighbouringLeave(
  affiliationId: string,
  from: Date,
  to: Date,
  excludeApplicationId: string | null,
  tx?: Tx,
) {
  const DAY_MS = 86_400_000;
  return handle(tx).leaveApplication.findMany({
    where: {
      affiliationId,
      deletedAt: null,
      status: { in: ['PENDING', 'APPROVED'] },
      fromDate: { lte: new Date(to.getTime() + DAY_MS) },
      toDate: { gte: new Date(from.getTime() - DAY_MS) },
      ...(excludeApplicationId === null ? {} : { id: { not: excludeApplicationId } }),
    },
    include: { leaveType: true },
  });
}

export async function insertApplication(data: Prisma.LeaveApplicationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).leaveApplication.create({ data, include: withDays });
}

export async function updateApplication(
  id: string,
  data: Prisma.LeaveApplicationUncheckedUpdateInput,
  tx?: Tx,
) {
  return handle(tx).leaveApplication.update({ where: { id }, data, include: withDays });
}

export async function replaceApplicationDays(
  applicationId: string,
  days: readonly Omit<Prisma.LeaveApplicationDayUncheckedCreateInput, 'applicationId'>[],
  tx?: Tx,
) {
  const db = handle(tx);
  await db.leaveApplicationDay.deleteMany({ where: { applicationId } });
  if (days.length === 0) return;
  await db.leaveApplicationDay.createMany({
    data: days.map((day) => ({ ...day, applicationId })),
  });
}

/** How many days of a type this person has taken across their whole career. */
export async function summariseCareerUsage(affiliationId: string, tx?: Tx) {
  const db = handle(tx);
  const [days, events] = await Promise.all([
    db.leaveApplicationDay.groupBy({
      by: ['chargedLeaveTypeId'],
      where: { application: { affiliationId, status: 'APPROVED', deletedAt: null } },
      _sum: { chargedDays: true },
    }),
    db.leaveApplication.groupBy({
      by: ['leaveTypeId'],
      where: { affiliationId, status: 'APPROVED', deletedAt: null, parentApplicationId: null },
      _count: { _all: true },
    }),
  ]);
  return { days, events };
}

/** Everyone in a set of affiliations with approved leave across a window. */
export async function findLeaveInWindow(
  affiliationIds: readonly string[],
  from: Date,
  to: Date,
  tx?: Tx,
) {
  if (affiliationIds.length === 0) return [];
  return handle(tx).leaveApplication.findMany({
    where: {
      affiliationId: { in: [...affiliationIds] },
      deletedAt: null,
      status: 'APPROVED',
      fromDate: { lte: to },
      toDate: { gte: from },
    },
    include: { leaveType: true },
  });
}
