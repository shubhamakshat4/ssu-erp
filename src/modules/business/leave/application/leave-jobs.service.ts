/**
 * The leave jobs.
 *
 * CLAUDE.md §7 sets the shape of all of them: idempotent and safely
 * re-runnable, one transaction per employee rather than per run, and a run log
 * with counts and failures.
 *
 * Idempotency here is not a flag or a lock — it is a question asked of the
 * ledger. "Has this employee already been credited casual leave for 2026 by
 * this job?" is answerable because every row a job writes carries its job code
 * as `reference_type` and the thing it was credited for as `reference_id`.
 * Running annual credit twice therefore credits nothing the second time, and
 * says so in the log rather than silently doing nothing.
 *
 * One transaction per employee matters for the same reason. Year-end across a
 * hundred and eighty people in one transaction is one lock held for minutes and
 * one failure that loses the lot; per employee, a failure costs one employee and
 * the log names them.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import { getLeaveTypes } from '@/modules/business/leave/application/leave-config.service';
import { appendToLedger, refreshBalance } from '@/modules/business/leave/application/leave-ledger.service';
import {
  applyCap,
  calculateAccrual,
  calculateProration,
  calculateYearEnd,
  lapseDateFor,
} from '@/modules/business/leave/domain/accrual';
import type { LeaveTypeConfig } from '@/modules/business/leave/domain/leave-type';
import {
  findLedgerEntries,
  summariseLedger,
} from '@/modules/business/leave/infrastructure/leave-ledger.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { searchAffiliations } from '@/modules/platform/affiliation/api';
import { describeWorkingDays, resolveCalendar } from '@/modules/platform/calendar/api';
import type { JobRunRecorder} from '@/modules/platform/masterdata/api';
import { runJob, type JobRunView } from '@/modules/platform/masterdata/api';

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const round = (value: number): number => Math.round(value * 100) / 100;
const monthName = (month: number): string =>
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month] ??
  String(month);

export interface JobOutcome {
  readonly run: JobRunView;
}

/** Everyone with a live employment, which is who every leave job is about. */
async function employeesFor(actor: Actor) {
  const result = await searchAffiliations(actor, { status: 'ACTIVE', pageSize: 1000 });
  return isErr(result) ? [] : result.data.data;
}

/**
 * A key that makes a job's own writes recognisable on a re-run.
 *
 * `reference_id` is a UUID column, so the discriminator has to live in
 * `reference_type`: "job:leave.annualCredit:2026" is enough to answer "have I
 * done this before" with a query rather than a flag somebody has to remember to
 * clear.
 */
const jobReference = (jobCode: string, ...parts: (string | number)[]): string =>
  [`job:${jobCode}`, ...parts.map(String)].join(':');

// ---------------------------------------------------------------------------
// leave.annualCredit
// ---------------------------------------------------------------------------

/**
 * Credits the fixed entitlements for a year.
 *
 * Pro-rated for anyone who joined during it (rule 12, ASM-18) and capped at the
 * point of credit, with a CAP_WITHHELD row recording what was not given and why
 * (rule 13, ASM-03).
 */
export async function runAnnualCredit(actor: Actor, year: number): Promise<Result<JobOutcome>> {
  const jobCode = 'leave.annualCredit';
  const reference = jobReference(jobCode, year);

  const result = await runJob(actor, jobCode, { year }, async (recorder) => {
    const typesResult = await getLeaveTypes(actor, { includeInactive: false });
    if (isErr(typesResult)) {
      recorder.fail('Could not read the leave configuration.');
      return;
    }

    const creditable = typesResult.data.filter(
      (type) => type.creditMethod === 'ANNUAL_UPFRONT' && type.entitlementDays !== null,
    );
    recorder.note(`${String(creditable.length)} types are credited annually.`);

    const employees = await employeesFor(actor);
    recorder.note(`${String(employees.length)} active employments.`);

    for (const employee of employees) {
      for (const type of creditable) {
        await creditOne(actor, recorder, employee, type, year, reference);
      }
    }
  });

  return isErr(result) ? result : ok({ run: result.data.run });
}

async function creditOne(
  actor: Actor,
  recorder: JobRunRecorder,
  employee: { id: string; startDate: Date; cadre: string },
  type: LeaveTypeConfig,
  year: number,
  reference: string,
): Promise<void> {
  const already = await findLedgerEntries({
    affiliationId: employee.id,
    leaveTypeId: type.id,
    year,
    referenceType: reference,
  });
  if (already.length > 0) {
    recorder.skip(`${type.code} already credited for ${String(year)}`, employee.id);
    return;
  }

  const proration = calculateProration(type, employee.startDate, year);
  if (proration.days <= 0) {
    recorder.skip(`${type.code} pro-rates to nothing for ${String(year)}`, employee.id);
    return;
  }

  const written = await withTransaction(async (tx) => {
    const totals = await summariseLedger(employee.id, year, tx);
    const balance = totals
      .filter((row) => row.leaveTypeId === type.id)
      .reduce((sum, row) => sum + num(row._sum.days), 0);

    const capped = applyCap(type, balance, proration.days);
    const entries = [
      {
        affiliationId: employee.id,
        leaveTypeId: type.id,
        year,
        transactionDate: new Date(Date.UTC(year, 0, 1)),
        transactionType: 'CREDIT' as const,
        days: capped.credited,
        referenceType: reference,
        referenceId: employee.id,
        reason: proration.prorated
          ? `Annual credit for ${String(year)}, pro-rated from ${employee.startDate.toISOString().slice(0, 10)}`
          : `Annual credit for ${String(year)}`,
      },
    ];

    if (capped.withheld > 0) {
      entries.push({
        affiliationId: employee.id,
        leaveTypeId: type.id,
        year,
        transactionDate: new Date(Date.UTC(year, 0, 1)),
        transactionType: 'CAP_WITHHELD' as never,
        days: capped.withheld,
        referenceType: reference,
        referenceId: employee.id,
        reason: `Withheld: the balance is at the ${String(type.maxAccumulation ?? 0)}-day cap`,
      });
    }

    const appended = await appendToLedger(actor, entries, tx);
    if (isErr(appended)) return appended;

    await refreshBalance(actor, employee.id, year, tx);
    return ok(capped);
  });

  if (isErr(written)) {
    recorder.fail(`${type.code}: ${written.error.message}`, employee.id);
    return;
  }
  recorder.succeed(
    `${type.code} credited ${String(written.data.credited)}${written.data.withheld > 0 ? `, ${String(written.data.withheld)} withheld at the cap` : ''}`,
    employee.id,
  );
}

// ---------------------------------------------------------------------------
// leave.monthlyAccrual
// ---------------------------------------------------------------------------

/**
 * Accrues earned leave for one month.
 *
 * The month's working days come from platform/calendar, resolved through each
 * employee's own calendar — a department with its own holidays accrues
 * differently, which is the point of the calendar resolution chain.
 *
 * ASM-16: earned leave accrues during probation but is not available until
 * confirmation. Accruing it is this job's business; the eligibility rules are
 * what withhold it, so a probationer is credited here and still cannot take it.
 */
export async function runMonthlyAccrual(
  actor: Actor,
  year: number,
  month: number,
): Promise<Result<JobOutcome>> {
  const jobCode = 'leave.monthlyAccrual';
  const reference = jobReference(jobCode, year, month);

  const result = await runJob(actor, jobCode, { year, month }, async (recorder) => {
    const typesResult = await getLeaveTypes(actor, { includeInactive: false });
    if (isErr(typesResult)) {
      recorder.fail('Could not read the leave configuration.');
      return;
    }

    const accruing = typesResult.data.filter((type) => type.creditMethod === 'MONTHLY_ACCRUAL');
    if (accruing.length === 0) {
      recorder.warn('No leave type is configured to accrue monthly.');
      return;
    }

    const from = new Date(Date.UTC(year, month, 1));
    const to = new Date(Date.UTC(year, month + 1, 0));
    const employees = await employeesFor(actor);
    recorder.note(
      `${monthName(month)} ${String(year)}, ${String(employees.length)} active employments, ${String(accruing.length)} accruing types.`,
    );

    /**
     * The month's working days, remembered per calendar rather than per person.
     *
     * A hundred and eighty people in one university share a handful of
     * calendars, and every one of them was being asked the same question: how
     * many working days were there in March? Resolving that is three or four
     * round trips, so the job spent most of its life re-deriving an answer it
     * already had — measured at a hundred and eighty seconds a month against a
     * remote database.
     *
     * Keyed by the *resolved* calendar and the exact period, so a department
     * with its own holidays still gets its own answer, and a mid-month joiner
     * whose period differs still gets theirs. This caches the calendar
     * service's answer; it does not compute one (guardrail 6).
     */
    const workingDaysByPeriod = new Map<string, number>();

    for (const employee of employees) {
      // Somebody who joined mid-month accrues from the working days they were
      // actually here for, not the whole month's.
      const start = toCalendarDay(employee.startDate) > from ? toCalendarDay(employee.startDate) : from;
      if (start > to) {
        recorder.skip('had not joined yet', employee.id);
        continue;
      }

      const calendar = await resolveCalendar(actor, employee.id, start);
      const key = `${isErr(calendar) ? `unresolved:${employee.id}` : calendar.data.id}|${start.toISOString()}`;

      let workingDays = workingDaysByPeriod.get(key);
      if (workingDays === undefined) {
        const breakdown = await describeWorkingDays(actor, employee.id, start, to);
        if (isErr(breakdown)) {
          recorder.fail(`could not resolve working days: ${breakdown.error.message}`, employee.id);
          continue;
        }
        workingDays = breakdown.data.workingDays;
        workingDaysByPeriod.set(key, workingDays);
      }

      for (const type of accruing) {
        await accrueOne(actor, recorder, employee, type, year, month, workingDays, reference);
      }
    }
  });

  return isErr(result) ? result : ok({ run: result.data.run });
}

async function accrueOne(
  actor: Actor,
  recorder: JobRunRecorder,
  employee: { id: string; cadre: string },
  type: LeaveTypeConfig,
  year: number,
  month: number,
  workingDays: number,
  reference: string,
): Promise<void> {
  const already = await findLedgerEntries({
    affiliationId: employee.id,
    leaveTypeId: type.id,
    year,
    referenceType: reference,
  });
  if (already.length > 0) {
    recorder.skip(`${type.code} already accrued for ${monthName(month)}`, employee.id);
    return;
  }

  const accrual = calculateAccrual(type, employee.cadre, workingDays);
  if (accrual.days <= 0) {
    recorder.skip(`${type.code} accrued nothing (${accrual.reason ?? 'no working days'})`, employee.id);
    return;
  }

  const written = await withTransaction(async (tx) => {
    const totals = await summariseLedger(employee.id, year, tx);
    const balance = totals
      .filter((row) => row.leaveTypeId === type.id)
      .reduce((sum, row) => sum + num(row._sum.days), 0);

    const capped = applyCap(type, balance, accrual.days);
    const entries = [
      {
        affiliationId: employee.id,
        leaveTypeId: type.id,
        year,
        transactionDate: new Date(Date.UTC(year, month + 1, 0)),
        transactionType: 'ACCRUAL' as const,
        days: capped.credited,
        referenceType: reference,
        referenceId: employee.id,
        reason: `${monthName(month)} ${String(year)}: ${String(workingDays)} working days ÷ ${String(accrual.divisor ?? 0)}`,
      },
    ];

    if (capped.withheld > 0) {
      entries.push({
        affiliationId: employee.id,
        leaveTypeId: type.id,
        year,
        transactionDate: new Date(Date.UTC(year, month + 1, 0)),
        transactionType: 'CAP_WITHHELD' as never,
        days: capped.withheld,
        referenceType: reference,
        referenceId: employee.id,
        reason: `Withheld: the balance is at the ${String(type.maxAccumulation ?? 0)}-day cap`,
      });
    }

    const appended = await appendToLedger(actor, entries, tx);
    if (isErr(appended)) return appended;

    await refreshBalance(actor, employee.id, year, tx);
    return ok(capped);
  });

  if (isErr(written)) {
    recorder.fail(`${type.code}: ${written.error.message}`, employee.id);
    return;
  }
  // The withheld amount belongs in the log as well as in the ledger. ASM-03's
  // whole argument for withholding rather than crediting-then-lapsing is that
  // an employee can see why a credit was smaller than they expected, and a run
  // log that only reports what *was* given answers the wrong question.
  recorder.succeed(
    `${type.code} accrued ${String(written.data.credited)}${written.data.withheld > 0 ? `, ${String(written.data.withheld)} withheld at the cap` : ''}`,
    employee.id,
  );
}

// ---------------------------------------------------------------------------
// leave.yearEndProcessing
// ---------------------------------------------------------------------------

/**
 * Closes a year and opens the next.
 *
 * Casual leave lapses; sick leave carries to thirty days and earned to a
 * hundred and twenty, with anything above the cap lapsing. Both halves are
 * written: a LAPSE row in the closing year and an OPENING row in the new one,
 * so an employee looking at January can see where their balance came from.
 */
export async function runYearEndProcessing(actor: Actor, year: number): Promise<Result<JobOutcome>> {
  const jobCode = 'leave.yearEndProcessing';
  const reference = jobReference(jobCode, year);

  const result = await runJob(actor, jobCode, { year }, async (recorder) => {
    const typesResult = await getLeaveTypes(actor, { includeInactive: true });
    if (isErr(typesResult)) {
      recorder.fail('Could not read the leave configuration.');
      return;
    }
    const byId = new Map(typesResult.data.map((type) => [type.id, type]));
    const employees = await employeesFor(actor);
    recorder.note(`Closing ${String(year)} for ${String(employees.length)} employments.`);

    for (const employee of employees) {
      const already = await findLedgerEntries({ affiliationId: employee.id, referenceType: reference });
      if (already.length > 0) {
        recorder.skip(`${String(year)} already closed`, employee.id);
        continue;
      }

      const closed = await withTransaction(async (tx) => {
        const totals = await summariseLedger(employee.id, year, tx);
        const balances = new Map<string, number>();
        for (const row of totals) {
          if (row.transactionType === 'CAP_WITHHELD') continue;
          balances.set(row.leaveTypeId, round((balances.get(row.leaveTypeId) ?? 0) + num(row._sum.days)));
        }

        const entries = [];
        const summary: string[] = [];

        for (const [leaveTypeId, balance] of balances) {
          const type = byId.get(leaveTypeId);
          if (type === undefined || balance <= 0) continue;

          const outcome = calculateYearEnd(type, balance);

          if (outcome.lapse > 0) {
            entries.push({
              affiliationId: employee.id,
              leaveTypeId,
              year,
              transactionDate: new Date(Date.UTC(year, 11, 31)),
              transactionType: 'LAPSE' as const,
              days: -outcome.lapse,
              referenceType: reference,
              referenceId: employee.id,
              reason:
                type.lapseOn === 'YEAR_END'
                  ? `${type.code} lapses at year end`
                  : `${type.code} above the ${String(type.maxAccumulation ?? 0)}-day accumulation cap`,
            });
          }

          if (outcome.carryForward > 0) {
            entries.push({
              affiliationId: employee.id,
              leaveTypeId,
              year: year + 1,
              transactionDate: new Date(Date.UTC(year + 1, 0, 1)),
              transactionType: 'OPENING' as const,
              days: outcome.carryForward,
              referenceType: reference,
              referenceId: employee.id,
              reason: `Carried forward from ${String(year)}`,
            });
          }

          summary.push(
            `${type.code}: ${String(outcome.carryForward)} carried, ${String(outcome.lapse)} lapsed`,
          );
        }

        if (entries.length === 0) return ok('nothing to close');

        const appended = await appendToLedger(actor, entries, tx);
        if (isErr(appended)) return appended;

        await refreshBalance(actor, employee.id, year, tx);
        await refreshBalance(actor, employee.id, year + 1, tx);
        return ok(summary.join('; '));
      });

      if (isErr(closed)) recorder.fail(closed.error.message, employee.id);
      else recorder.succeed(closed.data, employee.id);
    }
  });

  return isErr(result) ? result : ok({ run: result.data.run });
}

// ---------------------------------------------------------------------------
// leave.compOffExpiry
// ---------------------------------------------------------------------------

/**
 * Expires credits that lapse a fixed number of days after they are earned.
 *
 * Comp off is the one type configured this way, but nothing here names it: the
 * job asks the configuration which types lapse on a clock and walks their
 * credits. A second such type would be picked up by a re-run with no code
 * change.
 */
export async function runCompOffExpiry(actor: Actor, asOf: Date = new Date()): Promise<Result<JobOutcome>> {
  const jobCode = 'leave.compOffExpiry';
  const day = toCalendarDay(asOf);

  const result = await runJob(actor, jobCode, { asOf: day.toISOString().slice(0, 10) }, async (recorder) => {
    const typesResult = await getLeaveTypes(actor, { includeInactive: true });
    if (isErr(typesResult)) {
      recorder.fail('Could not read the leave configuration.');
      return;
    }

    const expiring = typesResult.data.filter(
      (type) => type.lapseOn === 'FIXED_DAYS' && type.lapseAfterDays !== null,
    );
    if (expiring.length === 0) {
      recorder.warn('No leave type expires on a fixed clock.');
      return;
    }
    recorder.note(`${String(expiring.length)} types expire on a clock.`);

    for (const type of expiring) {
      const credits = await findLedgerEntries({
        leaveTypeId: type.id,
        transactionType: { in: ['CREDIT', 'ACCRUAL'] },
      });

      for (const credit of credits) {
        const expiresOn = lapseDateFor(type, credit.transactionDate);
        if (expiresOn === null || expiresOn.getTime() >= day.getTime()) {
          recorder.skip(`${type.code} credit of ${credit.transactionDate.toISOString().slice(0, 10)} is still live`, credit.affiliationId);
          continue;
        }

        const reference = jobReference(jobCode, credit.id);
        const already = await findLedgerEntries({
          affiliationId: credit.affiliationId,
          referenceType: reference,
        });
        if (already.length > 0) {
          recorder.skip(`${type.code} credit already expired`, credit.affiliationId);
          continue;
        }

        const written = await withTransaction(async (tx) => {
          const appended = await appendToLedger(
            actor,
            [
              {
                affiliationId: credit.affiliationId,
                leaveTypeId: type.id,
                year: credit.year,
                transactionDate: expiresOn,
                transactionType: 'LAPSE' as const,
                days: -num(credit.days),
                referenceType: reference,
                referenceId: credit.affiliationId,
                reason: `${type.code} earned on ${credit.transactionDate.toISOString().slice(0, 10)} expired after ${String(type.lapseAfterDays ?? 0)} days`,
              },
            ],
            tx,
          );
          if (isErr(appended)) return appended;
          await refreshBalance(actor, credit.affiliationId, credit.year, tx);
          return ok(num(credit.days));
        });

        if (isErr(written)) recorder.fail(written.error.message, credit.affiliationId);
        else recorder.succeed(`${type.code}: ${String(written.data)} days expired`, credit.affiliationId);
      }
    }
  });

  return isErr(result) ? result : ok({ run: result.data.run });
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

export interface BalanceDiscrepancy {
  readonly affiliationId: string;
  readonly leaveTypeId: string;
  readonly leaveTypeCode: string;
  readonly stored: number;
  readonly fromLedger: number;
  readonly difference: number;
}

export interface ReconciliationResult {
  readonly year: number;
  readonly checked: number;
  readonly discrepancies: readonly BalanceDiscrepancy[];
}

/**
 * Recomputes every balance from the ledger and compares.
 *
 * The acceptance criterion is that this always reports zero. It is worth having
 * even so: the stored balance is a convenience and the ledger is the truth, and
 * the only way to keep believing that is to check. A discrepancy here means a
 * write path updated one without the other, and it is far better found by a job
 * than by an employee.
 */
export async function reconcileBalances(actor: Actor, year: number): Promise<Result<ReconciliationResult>> {
  const typesResult = await getLeaveTypes(actor, { includeInactive: true });
  if (isErr(typesResult)) return typesResult;
  const codeById = new Map(typesResult.data.map((type) => [type.id, type.code]));

  const employees = await employeesFor(actor);
  const discrepancies: BalanceDiscrepancy[] = [];
  let checked = 0;

  for (const employee of employees) {
    const [totals, stored] = await Promise.all([
      summariseLedger(employee.id, year),
      storedBalances(employee.id, year),
    ]);

    const fromLedger = new Map<string, number>();
    for (const row of totals) {
      // CAP_WITHHELD records what was *not* credited, so it is deliberately
      // absent from the sum — including it would credit the days it exists to
      // say were withheld.
      if (row.transactionType === 'CAP_WITHHELD') continue;
      fromLedger.set(row.leaveTypeId, round((fromLedger.get(row.leaveTypeId) ?? 0) + num(row._sum.days)));
    }

    for (const [leaveTypeId, expected] of fromLedger) {
      checked += 1;
      const actual = stored.get(leaveTypeId) ?? 0;
      if (Math.abs(actual - expected) > 0.001) {
        discrepancies.push({
          affiliationId: employee.id,
          leaveTypeId,
          leaveTypeCode: codeById.get(leaveTypeId) ?? leaveTypeId,
          stored: actual,
          fromLedger: expected,
          difference: round(actual - expected),
        });
      }
    }
  }

  return ok({ year, checked, discrepancies });
}

/**
 * Rebuilds the materialised balances for a year from the ledger.
 *
 * `reconcileBalances` answers whether the two agree; this is what puts them
 * back in agreement. The distinction is deliberate — a check that silently
 * repairs is a check that can never fail, and the reconciliation's value is
 * that it *can*.
 *
 * Needed whenever ledger rows arrive by a route that did not maintain the
 * balance alongside them: the demo seeder writes eighteen months of history in
 * batches, and a migration or a corrected import would do the same. Every
 * figure is recomputed in full from the ledger rather than adjusted, so a
 * rebuild is idempotent and cannot drift.
 */
export async function rebuildBalances(
  actor: Actor,
  year: number,
  affiliationIds?: readonly string[],
): Promise<Result<{ readonly rebuilt: number }>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_BALANCE_ADJUST);
  if (isErr(allowed)) return allowed;

  const targets =
    affiliationIds === undefined ? (await employeesFor(actor)).map((row) => row.id) : affiliationIds;

  // One transaction per employee, as with every other job here: a failure
  // costs one person's balances rather than the whole run.
  for (const affiliationId of targets) {
    await withTransaction(async (tx) => {
      await refreshBalance(actor, affiliationId, year, tx);
      return ok(undefined);
    });
  }

  return ok({ rebuilt: targets.length });
}

async function storedBalances(affiliationId: string, year: number, tx?: Tx): Promise<Map<string, number>> {
  const { findBalances } = await import('@/modules/business/leave/infrastructure/leave-ledger.repository');
  const rows = await findBalances(affiliationId, year, tx);
  return new Map(rows.map((row) => [row.leaveTypeId, num(row.closingBalance)]));
}
