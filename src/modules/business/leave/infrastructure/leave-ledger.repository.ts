import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function findLedgerEntries(
  where: Prisma.LeaveLedgerWhereInput,
  tx?: Tx,
) {
  return handle(tx).leaveLedger.findMany({
    where,
    orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
  });
}

/**
 * The last row for one affiliation, type and year.
 *
 * Locked with `FOR UPDATE` so two approvals landing at once cannot both read
 * the same running balance and write the same `balance_after`. The ledger would
 * still sum correctly — it is append only — but the column an employee reads
 * would be wrong, and a reconciliation would flag a discrepancy that never
 * existed in the money.
 */
export async function lockLatestEntry(
  affiliationId: string,
  leaveTypeId: string,
  year: number,
  tx: Tx,
): Promise<{ balanceAfter: string } | null> {
  const rows = await tx.$queryRaw<{ balance_after: string }[]>`
    SELECT balance_after
    FROM leave_ledger
    WHERE affiliation_id = ${affiliationId}::uuid
      AND leave_type_id = ${leaveTypeId}::uuid
      AND year = ${year}
    ORDER BY transaction_date DESC, created_at DESC
    LIMIT 1
    FOR UPDATE
  `;
  const row = rows[0];
  return row === undefined ? null : { balanceAfter: row.balance_after };
}

export async function insertLedgerEntries(
  entries: readonly Prisma.LeaveLedgerUncheckedCreateInput[],
  tx?: Tx,
) {
  const db = handle(tx);
  const created = [];
  for (const entry of entries) {
    created.push(await db.leaveLedger.create({ data: entry }));
  }
  return created;
}

export async function findBalance(
  affiliationId: string,
  leaveTypeId: string,
  year: number,
  tx?: Tx,
) {
  return handle(tx).leaveBalance.findFirst({ where: { affiliationId, leaveTypeId, year } });
}

export async function findBalances(affiliationId: string, year: number, tx?: Tx) {
  return handle(tx).leaveBalance.findMany({
    where: { affiliationId, year },
    include: { leaveType: true },
    orderBy: { leaveType: { sortOrder: 'asc' } },
  });
}

export async function upsertBalance(
  affiliationId: string,
  leaveTypeId: string,
  year: number,
  data: Omit<Prisma.LeaveBalanceUncheckedCreateInput, 'affiliationId' | 'leaveTypeId' | 'year'>,
  tx?: Tx,
) {
  return handle(tx).leaveBalance.upsert({
    where: { affiliationId_leaveTypeId_year: { affiliationId, leaveTypeId, year } },
    create: { affiliationId, leaveTypeId, year, ...data },
    update: data,
  });
}

/** Totals per transaction type, so a balance is one query rather than a scan. */
export async function summariseLedger(affiliationId: string, year: number, tx?: Tx) {
  return handle(tx).leaveLedger.groupBy({
    by: ['leaveTypeId', 'transactionType'],
    where: { affiliationId, year },
    _sum: { days: true },
  });
}

/** Days held by applications that have been submitted but not yet decided. */
export async function summariseReservations(affiliationId: string, year: number, tx?: Tx) {
  return handle(tx).leaveApplicationDay.groupBy({
    by: ['chargedLeaveTypeId'],
    where: {
      application: { affiliationId, status: 'PENDING', deletedAt: null },
      date: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) },
    },
    _sum: { chargedDays: true },
  });
}
