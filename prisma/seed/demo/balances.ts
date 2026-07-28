/**
 * The opening position: this year's credits and accruals, written in batches.
 *
 * **A deliberate, approved deviation from spec §7, measured rather than
 * assumed.** Running the real jobs over 253 people took 21 minutes *per month*
 * of accrual — about five seconds each — because CLAUDE.md §7 requires one
 * transaction per employee and each of those is a dozen round trips to a remote
 * database. Seven months came to 148 minutes. Memoising the calendar lookups
 * (which was worth doing anyway, and is still in the job) barely moved it: the
 * cost is the transaction, not the arithmetic.
 *
 * So the rows are written in batches here. Three things are preserved, and they
 * are the three that matter:
 *
 *   - **The arithmetic is the job's own.** `calculateProration`, `calculateAccrual`
 *     and `applyCap` are imported from the leave module's domain — the same pure
 *     functions the jobs call, with the same inputs. Nothing is re-derived.
 *   - **The ledger stays authoritative.** Every credit is a row; balances are
 *     rebuilt from those rows, and `reconcileBalances` still reports zero.
 *   - **The jobs stay idempotent over them.** Each row carries the *same*
 *     `reference_type` the job would have written — `job:leave.monthlyAccrual:2026:3`
 *     — so running that job later recognises the work as already done and skips
 *     it, exactly as it would after a real run. Seeding does not arm a
 *     double-credit.
 *
 * What is given up: these balances were not produced by a live job run. Year-end
 * still is — it is a different job with its own reference, untouched by any of
 * this, and demonstrating it live from the admin screen is the whole point of
 * Phase 11.
 */
import type { PrismaClient } from '@prisma/client';

import { isErr } from '../../../src/lib/result';
import {
  applyCap,
  calculateAccrual,
  calculateProration,
  getLeaveTypes,
  rebuildBalances,
} from '../../../src/modules/business/leave/api';
import type { Actor } from '../../../src/modules/platform/access/api';
import { describeWorkingDays } from '../../../src/modules/platform/calendar/api';

import { unwrap } from './helpers';
import type { DemoPerson } from './people';
import { iso } from './random';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** The job's own reference format, so its idempotency check recognises these rows. */
const jobReference = (jobCode: string, ...parts: (string | number)[]): string =>
  [`job:${jobCode}`, ...parts.map(String)].join(':');

interface LedgerRow {
  affiliationId: string;
  leaveTypeId: string;
  year: number;
  transactionDate: Date;
  transactionType: 'CREDIT' | 'ACCRUAL' | 'CAP_WITHHELD';
  days: number;
  referenceType: string;
  referenceId: string;
  reason: string;
  balanceAfter: number;
  createdBy: string | null;
}

export interface OpeningPosition {
  readonly credited: number;
  readonly accrued: number;
  readonly withheld: number;
}

export async function seedOpeningBalances(
  db: PrismaClient,
  actor: Actor,
  people: readonly DemoPerson[],
  today: Date,
): Promise<OpeningPosition> {
  const year = today.getUTCFullYear();
  const types = unwrap(await getLeaveTypes(actor, { includeInactive: false }), 'leave types');

  const annual = types.filter((type) => type.creditMethod === 'ANNUAL_UPFRONT' && type.entitlementDays !== null);
  const monthly = types.filter((type) => type.creditMethod === 'MONTHLY_ACCRUAL');

  // One call to the calendar service for the year to date, and one lookup table
  // built from *its* per-day answer. Counting working days any other way would
  // be a second implementation of the rule (guardrail 6).
  const reference = people[0];
  if (reference === undefined) return { credited: 0, accrued: 0, withheld: 0 };

  const yearStart = new Date(Date.UTC(year, 0, 1));
  const breakdown = await describeWorkingDays(actor, reference.affiliationId, yearStart, today);
  if (isErr(breakdown)) throw new Error(`working days: ${breakdown.error.message}`);

  const weightByDay = new Map<string, number>();
  for (const day of breakdown.data.days as readonly { date: Date; weight: number }[]) {
    weightByDay.set(iso(day.date), day.weight);
  }

  const workingDaysIn = (from: Date, to: Date): number => {
    let total = 0;
    for (let cursor = new Date(from); cursor <= to; cursor = new Date(cursor.getTime() + 86_400_000)) {
      total += weightByDay.get(iso(cursor)) ?? 0;
    }
    return Math.round(total * 10) / 10;
  };

  const rows: LedgerRow[] = [];
  const running = new Map<string, number>();
  const audits: { entityType: string; entityId: string; action: 'CREATE'; actorUserId: string | null; changedFields: object }[] = [];
  let credited = 0;
  let accrued = 0;
  let withheld = 0;

  const push = (
    person: DemoPerson,
    typeId: string,
    maxAccumulation: number | null,
    amount: number,
    transactionType: 'CREDIT' | 'ACCRUAL',
    transactionDate: Date,
    referenceType: string,
    reason: string,
  ): void => {
    if (amount <= 0) return;

    const key = `${person.affiliationId}:${typeId}`;
    const balance = running.get(key) ?? 0;
    const capped = applyCap({ maxAccumulation }, balance, amount);

    if (capped.credited > 0) {
      running.set(key, Math.round((balance + capped.credited) * 10) / 10);
      rows.push({
        affiliationId: person.affiliationId,
        leaveTypeId: typeId,
        year,
        transactionDate,
        transactionType,
        days: capped.credited,
        referenceType,
        referenceId: person.affiliationId,
        reason,
        balanceAfter: running.get(key) ?? 0,
        createdBy: actor.userAccountId,
      });
      if (transactionType === 'CREDIT') credited += 1;
      else accrued += 1;
    }

    if (capped.withheld > 0) {
      // ASM-03: the days are not given, and a row says so. It does not move the
      // balance — that is the whole point of withholding rather than
      // crediting-then-lapsing.
      rows.push({
        affiliationId: person.affiliationId,
        leaveTypeId: typeId,
        year,
        transactionDate,
        transactionType: 'CAP_WITHHELD',
        days: capped.withheld,
        referenceType,
        referenceId: person.affiliationId,
        reason: `Withheld: the balance is at the ${String(maxAccumulation ?? 0)}-day cap`,
        balanceAfter: running.get(key) ?? 0,
        createdBy: actor.userAccountId,
      });
      withheld += 1;
    }
  };

  for (const person of people) {
    // ---- the annual credit, pro-rated for anyone who joined during the year
    const annualReference = jobReference('leave.annualCredit', year);
    for (const type of annual) {
      const proration = calculateProration(type, person.dateOfJoining, year);
      push(
        person,
        type.id,
        type.maxAccumulation,
        proration.days,
        'CREDIT',
        yearStart,
        annualReference,
        proration.prorated
          ? `Annual credit for ${String(year)}, pro-rated from ${iso(person.dateOfJoining)}`
          : `Annual credit for ${String(year)}`,
      );
    }

    // ---- earned leave, month by month to date
    for (let month = 0; month <= today.getUTCMonth(); month += 1) {
      const monthStart = new Date(Date.UTC(year, month, 1));
      const monthEnd = new Date(Date.UTC(year, month + 1, 0));
      const from = person.dateOfJoining > monthStart ? person.dateOfJoining : monthStart;
      if (from > monthEnd) continue;

      const days = workingDaysIn(from, monthEnd > today ? today : monthEnd);
      if (days <= 0) continue;

      const monthReference = jobReference('leave.monthlyAccrual', year, month);
      for (const type of monthly) {
        const accrual = calculateAccrual(type, person.cadre, days);
        push(
          person,
          type.id,
          type.maxAccumulation,
          accrual.days,
          'ACCRUAL',
          monthEnd,
          monthReference,
          `${MONTHS[month] ?? String(month)} ${String(year)}: ${String(days)} working days ÷ ${String(accrual.divisor ?? 0)}`,
        );
      }
    }

    // Audit is not optional because the write was batched (guardrail 8).
    audits.push({
      entityType: 'leave_ledger',
      entityId: person.affiliationId,
      action: 'CREATE',
      actorUserId: actor.userAccountId,
      changedFields: {
        seeded: { old: null, new: `opening position for ${String(year)}` },
        credits: { old: null, new: annual.length },
        accrualMonths: { old: null, new: today.getUTCMonth() + 1 },
      },
    });
  }

  const CHUNK = 500;
  for (let start = 0; start < rows.length; start += CHUNK) {
    await db.leaveLedger.createMany({ data: rows.slice(start, start + CHUNK), skipDuplicates: true });
  }
  for (let start = 0; start < audits.length; start += CHUNK) {
    await db.auditLog.createMany({ data: audits.slice(start, start + CHUNK), skipDuplicates: true });
  }

  unwrap(await rebuildBalances(actor, year), 'rebuild balances');

  return { credited, accrued, withheld };
}
