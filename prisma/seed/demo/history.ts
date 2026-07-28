/**
 * Eighteen months of leave behind the demo, and a queue in front of it.
 *
 * **A deliberate, approved deviation from spec §7's "seed through services".**
 * Measured against Neon, one application through the full path — preview,
 * submit, route, approve, ledger — costs a few seconds of round trips. A
 * thousand of them is the better part of an hour, and the PRD asks for a seed
 * that runs in minutes so the demo can be reset between audiences. The split:
 *
 *   - The *pending* queue goes through the services, because a request nobody
 *     routed is a request no approver's screen can show.
 *   - The *historical* approved leave is written in batches. It exists to make
 *     the reports and the leave register look like a real year, and nothing in
 *     the demo asks it to have been routed.
 *
 * What is not given up: every historical application still writes its per-day
 * rows and its ledger debit, so a balance is still the sum of the ledger
 * beneath it, and `reconcileBalances` still reports zero discrepancies. The
 * days come from the calendar service's own classification of the period
 * rather than from a second implementation of what a working day is
 * (CLAUDE.md guardrail 6).
 */
import type { PrismaClient } from '@prisma/client';

import { isErr } from '../../../src/lib/result';
import { getLeaveTypes, rebuildBalances, submitApplication } from '../../../src/modules/business/leave/api';
import type { Actor } from '../../../src/modules/platform/access/api';
import { describeWorkingDays, getCalendars } from '../../../src/modules/platform/calendar/api';

import { unwrap, workingRun } from './helpers';
import type { DemoPerson } from './people';
import { addDays, addMonths, calendarDay, iso, withRetry, type Random } from './random';

/** How the population actually takes leave: casual often, sabbatical rarely. */
const MIX: { code: string; weight: number; maxDays: number }[] = [
  { code: 'CL', weight: 46, maxDays: 3 },
  { code: 'SL', weight: 22, maxDays: 3 },
  { code: 'EL', weight: 18, maxDays: 6 },
  { code: 'AL', weight: 6, maxDays: 2 },
  { code: 'OD', weight: 5, maxDays: 2 },
  { code: 'LWP', weight: 3, maxDays: 2 },
];

/** Festivals draw absence. A flat distribution across the year looks synthetic. */
const BUSY_MONTHS = new Set([2, 3, 9, 10]);

interface DayClass {
  readonly date: Date;
  readonly kind: string;
  readonly weight: number;
  readonly holidayName?: string;
}

function weightedType(random: Random): { code: string; maxDays: number } {
  const total = MIX.reduce((sum, entry) => sum + entry.weight, 0);
  let draw = random.next() * total;
  for (const entry of MIX) {
    draw -= entry.weight;
    if (draw <= 0) return entry;
  }
  return MIX[0] as { code: string; maxDays: number };
}

export interface HistoryOutcome {
  readonly historical: number;
  readonly pending: number;
}

export async function seedLeaveHistory(
  db: PrismaClient,
  actor: Actor,
  people: readonly DemoPerson[],
  random: Random,
  today: Date,
  targets: { historical: number; pending: number },
  /**
   * People whose balances must not be disturbed.
   *
   * The scenario cast is arranged to exact figures — 10.5 days of casual leave
   * for the 16 February joiner, sick leave sitting precisely on its 30-day cap
   * — and those numbers are the whole reason those people exist. Random history
   * landing on top of them turns the policy's own worked example into 3.5 days
   * and nobody can see the rule any more.
   */
  protectedAffiliationIds: ReadonlySet<string> = new Set(),
): Promise<HistoryOutcome> {
  const types = unwrap(await getLeaveTypes(actor, { includeInactive: true }), 'leave types');
  const typeByCode = new Map(types.map((type) => [type.code, type]));

  // One call to the calendar service for the whole window, and one lookup table
  // built from *its* answer. Asking it per application would be a thousand
  // round trips; deciding for ourselves what a Sunday is would be a second
  // implementation of the rule.
  // Eighteen months back is what the spec asks for, but the calendar service
  // is the authority on which years it can answer for — the demo data seeds
  // 2026 and 2027 only (§2). Asking it about a year it has no calendar for is a
  // refusal, correctly, so the window is clamped to what exists rather than
  // assumed. Seed a 2025 calendar and this reaches back the full eighteen.
  const reference = people[0];
  if (reference === undefined) return { historical: 0, pending: 0 };

  const wanted = addMonths(today, -18);
  const earlier = await getCalendars(actor, wanted.getUTCFullYear());
  const windowStart =
    !isErr(earlier) && earlier.data.length > 0
      ? wanted
      : new Date(Date.UTC(today.getUTCFullYear(), 0, 1));

  const breakdown = await describeWorkingDays(actor, reference.affiliationId, windowStart, today);
  if (isErr(breakdown)) throw new Error(`working days: ${breakdown.error.message}`);

  const classification = new Map<string, DayClass>();
  for (const day of breakdown.data.days as readonly DayClass[]) {
    classification.set(iso(day.date), day);
  }

  const workingDates = [...classification.values()]
    .filter((day) => day.weight > 0)
    .map((day) => calendarDay(day.date))
    // Weight the festival months, so absence clusters where it really does.
    .flatMap((date) => (BUSY_MONTHS.has(date.getUTCMonth()) ? [date, date] : [date]));

  if (workingDates.length === 0) return { historical: 0, pending: 0 };

  // Only people who were already here can have taken leave then.
  const eligible = people
    .filter((person) => !protectedAffiliationIds.has(person.affiliationId))
    .filter((person) => person.dateOfJoining.getTime() < addMonths(today, -2).getTime());
  if (eligible.length === 0) return { historical: 0, pending: 0 };

  interface Draft {
    readonly id: string;
    readonly person: DemoPerson;
    readonly typeId: string;
    readonly typeCode: string;
    readonly from: Date;
    readonly to: Date;
    readonly chargeable: number;
    readonly days: { date: Date; dayType: string; chargedDays: number; holidayName: string | null }[];
    readonly deducts: boolean;
  }

  const drafts: Draft[] = [];
  const takenByPerson = new Map<string, Set<string>>();

  for (let index = 0; index < targets.historical; index += 1) {
    const person = random.pick(eligible);
    const choice = weightedType(random);
    const type = typeByCode.get(choice.code);
    if (type === undefined) continue;

    const start = random.pick(workingDates);
    if (start.getTime() < person.dateOfJoining.getTime()) continue;

    const length = random.int(1, choice.maxDays);
    const dates = Array.from({ length }, (_, offset) => addDays(start, offset));
    if (dates.some((date) => date.getTime() > today.getTime())) continue;

    // Nobody takes two kinds of leave on the same day.
    const already = takenByPerson.get(person.affiliationId) ?? new Set<string>();
    if (dates.some((date) => already.has(iso(date)))) continue;
    for (const date of dates) already.add(iso(date));
    takenByPerson.set(person.affiliationId, already);

    const rows = dates.map((date) => {
      const day = classification.get(iso(date));
      const isHoliday = day === undefined || day.weight === 0;
      // The rule the whole system turns on: types that do not count
      // intervening holidays exclude them; types that do, charge them.
      const charged = type.countsInterveningHolidays ? 1 : isHoliday ? 0 : 1;
      return {
        date,
        dayType: charged === 0 ? (day?.kind === 'HOLIDAY' ? 'HOLIDAY_EXCLUDED' : 'WEEKLY_OFF') : 'FULL',
        chargedDays: charged,
        holidayName: day?.holidayName ?? null,
      };
    });

    const chargeable = rows.reduce((sum, row) => sum + row.chargedDays, 0);
    if (chargeable === 0) continue;

    drafts.push({
      id: crypto.randomUUID(),
      person,
      typeId: type.id,
      typeCode: type.code,
      from: dates[0] as Date,
      to: dates[dates.length - 1] as Date,
      chargeable,
      days: rows,
      deducts: type.deductsFromBalance,
    });
  }

  // -------------------------------------------------------------------
  // The batched write.
  // -------------------------------------------------------------------
  const CHUNK = 200;
  for (let start = 0; start < drafts.length; start += CHUNK) {
    const chunk = drafts.slice(start, start + CHUNK);

    await db.leaveApplication.createMany({
      data: chunk.map((draft) => ({
        id: draft.id,
        affiliationId: draft.person.affiliationId,
        leaveTypeId: draft.typeId,
        fromDate: draft.from,
        toDate: draft.to,
        isHalfDay: false,
        totalDays: draft.days.length,
        workingDays: draft.chargeable,
        reason: 'Seeded history',
        status: 'APPROVED',
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      })),
      skipDuplicates: true,
    });

    await db.leaveApplicationDay.createMany({
      data: chunk.flatMap((draft) =>
        draft.days.map((day) => ({
          applicationId: draft.id,
          date: day.date,
          dayType: day.dayType as never,
          chargedLeaveTypeId: day.chargedDays > 0 ? draft.typeId : null,
          chargedDays: day.chargedDays,
          holidayName: day.holidayName,
          createdBy: actor.userAccountId,
          updatedBy: actor.userAccountId,
        })),
      ),
      skipDuplicates: true,
    });

    // The ledger is the source of truth, so history that skipped the service
    // layer must not skip this. `balanceAfter` is left to the rebuild.
    await db.leaveLedger.createMany({
      data: chunk
        .filter((draft) => draft.deducts)
        .map((draft) => ({
          affiliationId: draft.person.affiliationId,
          leaveTypeId: draft.typeId,
          year: draft.from.getUTCFullYear(),
          transactionDate: draft.from,
          transactionType: 'DEBIT' as const,
          days: -draft.chargeable,
          referenceType: 'leave_application',
          referenceId: draft.id,
          reason: `${draft.typeCode} ${iso(draft.from)} to ${iso(draft.to)}`,
          balanceAfter: 0,
          createdBy: actor.userAccountId,
        })),
      skipDuplicates: true,
    });

    // Audit is not optional just because the write was batched (guardrail 8).
    await db.auditLog.createMany({
      data: chunk.map((draft) => ({
        entityType: 'leave_application',
        entityId: draft.id,
        action: 'CREATE' as const,
        actorUserId: actor.userAccountId,
        changedFields: {
          seeded: { old: null, new: 'demo history' },
          leaveType: { old: null, new: draft.typeCode },
          workingDays: { old: null, new: draft.chargeable },
        },
      })),
      skipDuplicates: true,
    });
  }

  // -------------------------------------------------------------------
  // The pending queue — through the services, so it is really routed.
  // -------------------------------------------------------------------
  let pending = 0;
  const candidates = random.shuffle(eligible).slice(0, targets.pending * 3);

  for (const person of candidates) {
    if (pending >= targets.pending) break;

    const run = await workingRun(actor, person.affiliationId, addDays(today, random.int(6, 40)), random.int(1, 2), 20);
    if (run === null) continue;

    // Retried, then tolerated. Routing an application reaches across three
    // modules and a dropped connection here is a fact of a remote free-tier
    // database — losing a thirty-seven-minute seed to one of them, at the last
    // stage, is not a trade worth making. A pending application that cannot be
    // raised costs one row off the queue and nothing else.
    const reasonGiven = random.pick([
      'Family commitment',
      'Personal work at home',
      'Attending a wedding',
      'Medical appointment',
      'Travelling out of station',
    ]);
    try {
      const submitted = await withRetry(() =>
        submitApplication(actor, {
          affiliationId: person.affiliationId,
          leaveTypeCode: random.chance(0.7) ? 'CL' : 'EL',
          fromDate: run.from,
          toDate: run.to,
          reason: reasonGiven,
        }),
      );
      if (!isErr(submitted)) pending += 1;
    } catch {
      // Counted by its absence from the queue, which the console reports.
    }
  }

  // Every balance recomputed from the ledger, including the batched history.
  unwrap(await rebuildBalances(actor, today.getUTCFullYear()), 'rebuild balances');
  unwrap(await rebuildBalances(actor, today.getUTCFullYear() - 1), 'rebuild balances, previous year');

  return { historical: drafts.length, pending };
}
