/**
 * Reads that answer a question about many people at once.
 *
 * Everything else in this module reads one employee's leave. A report reads two
 * hundred and fifty, and doing that by asking the same question two hundred and
 * fifty times is the difference between a page that renders and a page that
 * times out.
 *
 * These are aggregates and joins *within* this module's own tables — balance to
 * leave type, application to its days. Nothing here reaches across a module
 * boundary: the employee's name and department are resolved by their owners and
 * joined in memory by the service above (guardrail 2).
 */
import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

/** Every balance for a year, for the employees named. */
export async function listBalancesFor(
  affiliationIds: readonly string[],
  year: number,
  leaveTypeId?: string,
  tx?: Tx,
) {
  return handle(tx).leaveBalance.findMany({
    where: {
      affiliationId: { in: [...affiliationIds] },
      year,
      ...(leaveTypeId === undefined ? {} : { leaveTypeId }),
    },
    include: { leaveType: { select: { id: true, code: true, name: true, sortOrder: true } } },
    orderBy: [{ affiliationId: 'asc' }, { leaveType: { sortOrder: 'asc' } }],
  });
}

/** Applications in a window, for the leave register. */
export async function listApplicationsInWindow(
  where: Prisma.LeaveApplicationWhereInput,
  take: number,
  tx?: Tx,
) {
  return handle(tx).leaveApplication.findMany({
    where: { ...where, deletedAt: null },
    include: { leaveType: { select: { code: true, name: true } } },
    orderBy: [{ fromDate: 'desc' }],
    take,
  });
}

/**
 * Days actually charged, grouped by month and type.
 *
 * Grouped from `leave_application_day` rather than from the application, so a
 * five-day leave that straddled a month boundary counts in both months and a
 * day that overflowed to loss of pay counts against the type it was charged to
 * — which is the whole reason the per-day table exists.
 */
export async function summariseAvailmentByMonth(
  affiliationIds: readonly string[],
  from: Date,
  to: Date,
  tx?: Tx,
) {
  return handle(tx).leaveApplicationDay.groupBy({
    by: ['chargedLeaveTypeId'],
    where: {
      date: { gte: from, lte: to },
      chargedDays: { gt: 0 },
      application: {
        deletedAt: null,
        status: 'APPROVED',
        affiliationId: { in: [...affiliationIds] },
      },
    },
    _sum: { chargedDays: true },
  });
}

/** The same, one month at a time, for a trend line. */
export async function summariseAvailmentForRange(
  affiliationIds: readonly string[],
  from: Date,
  to: Date,
  tx?: Tx,
) {
  return handle(tx).leaveApplicationDay.findMany({
    where: {
      date: { gte: from, lte: to },
      chargedDays: { gt: 0 },
      application: {
        deletedAt: null,
        status: 'APPROVED',
        affiliationId: { in: [...affiliationIds] },
      },
    },
    select: {
      date: true,
      chargedDays: true,
      chargedLeaveTypeId: true,
      application: { select: { affiliationId: true } },
    },
  });
}

/** How many applications sit at each status, for the dashboards. */
export async function countByStatus(affiliationIds: readonly string[], tx?: Tx) {
  return handle(tx).leaveApplication.groupBy({
    by: ['status'],
    where: { deletedAt: null, affiliationId: { in: [...affiliationIds] } },
    _count: { _all: true },
  });
}

/** Who is away on a given day — the manager's first question every morning. */
export async function listAwayOn(affiliationIds: readonly string[], date: Date, tx?: Tx) {
  return handle(tx).leaveApplication.findMany({
    where: {
      deletedAt: null,
      status: 'APPROVED',
      affiliationId: { in: [...affiliationIds] },
      fromDate: { lte: date },
      toDate: { gte: date },
    },
    include: { leaveType: { select: { code: true, name: true } } },
    orderBy: { fromDate: 'asc' },
  });
}

// ---------------------------------------------------------------------------
// Demo reset
//
// Reads and writes that exist only for the "reset between audiences" facility.
// They are here rather than in a module of their own because they touch this
// module's tables, and a repository is where that belongs.
// ---------------------------------------------------------------------------

/**
 * When the seeder finished.
 *
 * Taken from the newest row it wrote rather than from a stored timestamp: a
 * marker somebody has to remember to update is a marker that goes stale.
 */
export async function findSeedWatermark(tx?: Tx): Promise<Date | null> {
  const seeded = await handle(tx).leaveApplication.findFirst({
    where: { reason: 'Seeded history' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return seeded?.createdAt ?? null;
}

/** Removes leave activity created after the seed, and nothing else. */
export async function deleteActivitySince(
  watermark: Date,
  tx?: Tx,
): Promise<{ applications: number; ledger: number }> {
  const db = handle(tx);

  const applications = await db.leaveApplication.findMany({
    where: { createdAt: { gt: watermark } },
    select: { id: true },
  });
  const ids = applications.map((row) => row.id);

  await db.leaveApplicationDay.deleteMany({ where: { applicationId: { in: ids } } });
  const ledger = await db.leaveLedger.deleteMany({ where: { createdAt: { gt: watermark } } });
  await db.leaveApplication.deleteMany({ where: { id: { in: ids } } });

  return { applications: ids.length, ledger: ledger.count };
}
