/**
 * The leave ledger — the source of truth for every balance.
 *
 * Append only. Nothing here updates or deletes a row. A cancelled leave gets a
 * REVERSAL beside its DEBIT, not the absence of one, because the question an
 * employee asks is never "what is my balance" but "why did it change".
 *
 * `leave_balance` is a materialised view of this and is never authoritative.
 * It exists so a balance card is one row rather than a scan, and Phase 11's
 * reconciliation asserts the two agree.
 *
 * Reservations are the one thing not in the ledger. A pending application holds
 * days without having spent them; writing that as a transaction would mean
 * writing its reversal on every rejection, and the ledger would fill with pairs
 * that cancel out. `reserved` is derived from the pending applications.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import {
  findBalance,
  findBalances,
  findLedgerEntries,
  insertLedgerEntries,
  lockLatestEntry,
  summariseLedger,
  summariseReservations,
  upsertBalance,
} from '@/modules/business/leave/infrastructure/leave-ledger.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { fieldsOnCreate, recordAudit } from '@/modules/platform/audit/api';

const ENTITY_LEDGER = 'leave_ledger';

export const LEAVE_TRANSACTION_TYPES = [
  'OPENING',
  'CREDIT',
  'ACCRUAL',
  'DEBIT',
  'REVERSAL',
  'LAPSE',
  'CAP_WITHHELD',
  'ENCASHMENT',
  'ADJUSTMENT',
  'TRANSFER_IN',
] as const;
export type LeaveTransactionType = (typeof LEAVE_TRANSACTION_TYPES)[number];

/**
 * Which transaction types move the balance.
 *
 * CAP_WITHHELD is the interesting exclusion: it records what *would* have been
 * credited had the cap allowed it (ASM-03), so an employee can see why a credit
 * was smaller than they expected. Adding it to the balance would credit the
 * days it exists to say were not credited.
 */
const AFFECTS_BALANCE: ReadonlySet<LeaveTransactionType> = new Set([
  'OPENING',
  'CREDIT',
  'ACCRUAL',
  'DEBIT',
  'REVERSAL',
  'LAPSE',
  'ENCASHMENT',
  'ADJUSTMENT',
  'TRANSFER_IN',
]);

export interface LedgerEntryInput {
  readonly affiliationId: string;
  readonly leaveTypeId: string;
  readonly year: number;
  readonly transactionDate: Date;
  readonly transactionType: LeaveTransactionType;
  /** Signed: a debit is negative. The caller decides the sign, not this service. */
  readonly days: number;
  readonly referenceType?: string | null;
  readonly referenceId?: string | null;
  readonly reason?: string | null;
}

export interface LedgerEntryView {
  readonly id: string;
  readonly affiliationId: string;
  readonly leaveTypeId: string;
  readonly year: number;
  readonly transactionDate: Date;
  readonly transactionType: LeaveTransactionType;
  readonly days: number;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
  readonly reason: string | null;
  readonly balanceAfter: number;
  readonly createdAt: Date;
  readonly createdBy: string | null;
}

export interface LeaveBalanceView {
  readonly affiliationId: string;
  readonly leaveTypeId: string;
  readonly leaveTypeCode: string;
  readonly leaveTypeName: string;
  readonly year: number;
  readonly openingBalance: number;
  readonly credited: number;
  readonly availed: number;
  readonly encashed: number;
  readonly lapsed: number;
  readonly adjusted: number;
  readonly reserved: number;
  readonly closingBalance: number;
  /** What a new application may actually draw on: closing less reserved. */
  readonly available: number;
}

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * Appends entries and updates the derived balances.
 *
 * Always inside the caller's transaction. A ledger row that commits when the
 * application it describes rolled back is a balance nobody can explain.
 *
 * Entries for the same affiliation, type and year are chained in order, each
 * carrying the running balance after it. The last row is locked first, so two
 * approvals landing together cannot both read the same starting point.
 */
export async function appendToLedger(
  actor: Actor,
  entries: readonly LedgerEntryInput[],
  tx: Tx,
): Promise<Result<readonly LedgerEntryView[]>> {
  if (entries.length === 0) return ok([]);

  const running = new Map<string, number>();
  const touched = new Set<string>();
  const rows = [];

  for (const entry of entries) {
    const key = `${entry.affiliationId}|${entry.leaveTypeId}|${String(entry.year)}`;
    touched.add(key);

    if (!running.has(key)) {
      const latest = await lockLatestEntry(entry.affiliationId, entry.leaveTypeId, entry.year, tx);
      running.set(key, latest === null ? 0 : Number(latest.balanceAfter));
    }

    const before = running.get(key) ?? 0;
    const after = AFFECTS_BALANCE.has(entry.transactionType) ? round(before + entry.days) : before;
    running.set(key, after);

    rows.push({
      affiliationId: entry.affiliationId,
      leaveTypeId: entry.leaveTypeId,
      year: entry.year,
      transactionDate: toCalendarDay(entry.transactionDate),
      transactionType: entry.transactionType as never,
      days: entry.days,
      referenceType: entry.referenceType ?? null,
      referenceId: entry.referenceId ?? null,
      reason: entry.reason ?? null,
      balanceAfter: after,
      createdBy: actor.userAccountId,
    });
  }

  const created = await insertLedgerEntries(rows, tx);

  await recordAudit(
    actor,
    created.map((row) => ({
      entityType: ENTITY_LEDGER,
      entityId: row.id,
      action: 'CREATE' as const,
      changedFields: fieldsOnCreate({
        leaveTypeId: row.leaveTypeId,
        transactionType: row.transactionType,
        days: Number(row.days),
        balanceAfter: Number(row.balanceAfter),
        reason: row.reason,
      }),
    })),
    tx,
  );

  for (const key of touched) {
    const [affiliationId, leaveTypeId, year] = key.split('|');
    if (affiliationId === undefined || leaveTypeId === undefined || year === undefined) continue;
    await refreshBalance(actor, affiliationId, Number(year), tx);
  }

  return ok(created.map(toLedgerView));
}

function toLedgerView(row: Awaited<ReturnType<typeof insertLedgerEntries>>[number]): LedgerEntryView {
  return {
    id: row.id,
    affiliationId: row.affiliationId,
    leaveTypeId: row.leaveTypeId,
    year: row.year,
    transactionDate: row.transactionDate,
    transactionType: row.transactionType as LeaveTransactionType,
    days: num(row.days),
    referenceType: row.referenceType,
    referenceId: row.referenceId,
    reason: row.reason,
    balanceAfter: num(row.balanceAfter),
    createdAt: row.createdAt,
    createdBy: row.createdBy,
  };
}

/**
 * Recomputes the materialised balances for one affiliation and year.
 *
 * From the ledger, in full, rather than by adjusting the stored numbers. An
 * incremental update that drifts is a balance nobody can reconcile, and the
 * whole point of keeping the ledger authoritative is that this recomputation is
 * always available.
 */
export async function refreshBalance(
  actor: Actor,
  affiliationId: string,
  year: number,
  tx: Tx,
): Promise<void> {
  const [totals, reservations] = await Promise.all([
    summariseLedger(affiliationId, year, tx),
    summariseReservations(affiliationId, year, tx),
  ]);

  const reservedByType = new Map(
    reservations
      .filter((row) => row.chargedLeaveTypeId !== null)
      .map((row) => [row.chargedLeaveTypeId as string, num(row._sum.chargedDays)]),
  );

  const byType = new Map<string, Record<string, number>>();
  for (const row of totals) {
    const bucket = byType.get(row.leaveTypeId) ?? {};
    bucket[row.transactionType] = num(row._sum.days);
    byType.set(row.leaveTypeId, bucket);
  }
  for (const leaveTypeId of reservedByType.keys()) {
    if (!byType.has(leaveTypeId)) byType.set(leaveTypeId, {});
  }

  for (const [leaveTypeId, sums] of byType) {
    const opening = sums.OPENING ?? 0;
    const credited = (sums.CREDIT ?? 0) + (sums.ACCRUAL ?? 0) + (sums.TRANSFER_IN ?? 0);
    // Debits and reversals are stored signed, and `availed` is what a person
    // reads as "days taken" — so it is the net of the two, made positive.
    const availed = -((sums.DEBIT ?? 0) + (sums.REVERSAL ?? 0));
    const encashed = -(sums.ENCASHMENT ?? 0);
    const lapsed = -(sums.LAPSE ?? 0);
    const adjusted = sums.ADJUSTMENT ?? 0;
    const closing = round(opening + credited - availed - encashed - lapsed + adjusted);

    await upsertBalance(
      affiliationId,
      leaveTypeId,
      year,
      {
        openingBalance: opening,
        credited: round(credited),
        availed: round(availed),
        encashed: round(encashed),
        lapsed: round(lapsed),
        adjusted: round(adjusted),
        reserved: round(reservedByType.get(leaveTypeId) ?? 0),
        closingBalance: closing,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
  }
}

/** Every balance for one person and year, with what is actually available. */
export async function getBalances(
  actor: Actor,
  affiliationId: string,
  year: number,
  tx?: Tx,
): Promise<Result<readonly LeaveBalanceView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_BALANCE_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findBalances(affiliationId, year, tx);
  return ok(
    rows.map((row) => ({
      affiliationId: row.affiliationId,
      leaveTypeId: row.leaveTypeId,
      leaveTypeCode: row.leaveType.code,
      leaveTypeName: row.leaveType.name,
      year: row.year,
      openingBalance: num(row.openingBalance),
      credited: num(row.credited),
      availed: num(row.availed),
      encashed: num(row.encashed),
      lapsed: num(row.lapsed),
      adjusted: num(row.adjusted),
      reserved: num(row.reserved),
      closingBalance: num(row.closingBalance),
      available: round(num(row.closingBalance) - num(row.reserved)),
    })),
  );
}

/** What one type has available, for the application screen's live panel. */
export async function getAvailableDays(
  affiliationId: string,
  leaveTypeId: string,
  year: number,
  tx?: Tx,
): Promise<number> {
  const row = await findBalance(affiliationId, leaveTypeId, year, tx);
  return row === null ? 0 : round(num(row.closingBalance) - num(row.reserved));
}

export async function getLedger(
  actor: Actor,
  affiliationId: string,
  options: { leaveTypeId?: string; year?: number } = {},
  tx?: Tx,
): Promise<Result<readonly LedgerEntryView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_BALANCE_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findLedgerEntries(
    {
      affiliationId,
      ...(options.leaveTypeId === undefined ? {} : { leaveTypeId: options.leaveTypeId }),
      ...(options.year === undefined ? {} : { year: options.year }),
    },
    tx,
  );
  return ok(rows.map(toLedgerView));
}

/**
 * A manual correction, with a reason that is not optional.
 *
 * The reason is the whole control. An adjustment without one is indistinguishable
 * from a mistake, and the person who has to explain it six months later will not
 * be the person who made it.
 */
export async function adjustBalance(
  actor: Actor,
  input: {
    readonly affiliationId: string;
    readonly leaveTypeId: string;
    readonly year: number;
    readonly days: number;
    readonly reason: string;
  },
): Promise<Result<LedgerEntryView>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_BALANCE_ADJUST);
  if (isErr(allowed)) return allowed;

  if (input.reason.trim() === '') {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A balance adjustment needs a reason.');
  }
  if (input.days === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'An adjustment of nothing is not an adjustment.');
  }

  return withTransaction(async (tx) => {
    const appended = await appendToLedger(
      actor,
      [
        {
          affiliationId: input.affiliationId,
          leaveTypeId: input.leaveTypeId,
          year: input.year,
          transactionDate: new Date(),
          transactionType: 'ADJUSTMENT',
          days: input.days,
          referenceType: 'manual_adjustment',
          reason: input.reason.trim(),
        },
      ],
      tx,
    );
    if (isErr(appended)) return appended;

    const entry = appended.data[0];
    return entry === undefined
      ? err(ERROR_CODES.INTERNAL_ERROR, 'The adjustment was not written.')
      : ok(entry);
  });
}
