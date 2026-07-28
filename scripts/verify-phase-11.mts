/**
 * Proves the Phase 11 acceptance criteria against the real database.
 *
 *   - Balance recomputed from the ledger always equals the stored balance; a
 *     reconciliation check reports zero discrepancies
 *   - Running annualCredit twice for the same year produces no duplicate credit
 *   - Year-end processing lapses CL, carries SL within 30 and EL within 120,
 *     and logs withheld amounts
 *   - A manual adjustment requires a reason and appears in both ledger and audit
 *
 * The second criterion is the one worth being careful about. "No duplicate
 * credit" is easy to satisfy by accident — a job that errors on the second run
 * also produces no duplicate — so this asserts the stronger thing: the second
 * run succeeds, changes no balance, and says in its log that it skipped every
 * employee it had already credited.
 */
import { db } from '../src/lib/db';
import { bootstrapSubscriptions } from '../src/lib/bootstrap';
import { JOBS, findJob } from '../src/lib/jobs';
import { isErr, type Result } from '../src/lib/result';
import { systemActor } from '../src/lib/session';
import { createEmployee } from '../src/modules/business/employee/api';
import {
  adjustBalance,
  getBalances,
  getLedger,
  reconcileBalances,
  runAnnualCredit,
  runCompOffExpiry,
  runMonthlyAccrual,
  runYearEndProcessing,
} from '../src/modules/business/leave/api';
import { getJobRuns } from '../src/modules/platform/masterdata/api';
import { searchAuditLog } from '../src/modules/platform/audit/api';
import {
  createOrgUnit,
  getDesignations,
  getGrades,
  getLegalEntities,
} from '../src/modules/platform/organisation/api';

import { wakeDatabase } from './wake-db';

const actor = systemActor({ displayName: 'Phase 11 verification' });
const MARKER = 'P11V';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const startedAt = new Date();
const createdPeople: string[] = [];
const createdUnits: string[] = [];
const createdAffiliations: string[] = [];

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`    ok   ${label}`);
  } else {
    failed += 1;
    console.log(`    FAIL ${label}${detail === '' ? '' : ` — ${detail}`}`);
  }
}

function must<T>(result: Result<T>, what: string): T {
  if (isErr(result)) throw new Error(`${what}: ${result.error.code} ${result.error.message}`);
  return result.data;
}

async function main(): Promise<void> {
  console.log('Phase 11 acceptance — Leave balance, ledger and jobs');
  await wakeDatabase();
  bootstrapSubscriptions();

  const entity = must(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  const unit = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      code: `${MARKER}-DEPT`,
      name: 'Jobs Verification Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2015-01-01'),
    }),
    'org unit',
  );
  createdUnits.push(unit.id);

  const designation = must(await getDesignations(actor, true), 'designations')[0];
  const grade = must(await getGrades(actor, true), 'grades')[0];
  if (designation === undefined || grade === undefined) throw new Error('Seed data missing.');

  // Two employees so proration has something to distinguish: one from before
  // the year began, one who joined on the 16th of February — the policy's own
  // worked example.
  const veteran = must(
    await createEmployee(actor, {
      firstName: `${MARKER}VET`,
      lastName: 'Longserving',
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      dateOfJoining: day('2012-01-02'),
      legalEntityId: entity.id,
      orgUnitId: unit.id,
      designationId: designation.id,
      gradeId: grade.id,
      initialStatus: 'CONFIRMED',
    }),
    'veteran',
  );
  createdPeople.push(veteran.personId);
  createdAffiliations.push(veteran.affiliationId);

  const joiner = must(
    await createEmployee(actor, {
      firstName: `${MARKER}NEW`,
      lastName: 'Midyear',
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'NON_TEACHING',
      dateOfJoining: day('2026-02-16'),
      legalEntityId: entity.id,
      orgUnitId: unit.id,
      designationId: designation.id,
      gradeId: grade.id,
      initialStatus: 'CONFIRMED',
    }),
    'mid-year joiner',
  );
  createdPeople.push(joiner.personId);
  createdAffiliations.push(joiner.affiliationId);

  const year = 2026;
  const balanceFor = async (affiliationId: string, code: string, forYear = year): Promise<number> => {
    const balances = must(await getBalances(actor, affiliationId, forYear), 'balances');
    return balances.find((row) => row.leaveTypeCode === code)?.closingBalance ?? 0;
  };

  // ---------------------------------------------------------------------
  console.log('\n  1. The job registry');

  check('every job the PRD names is registered', JOBS.length === 7, `${String(JOBS.length)} jobs`);
  check(
    'and each one is reachable by its code',
    [
      'leave.annualCredit',
      'leave.monthlyAccrual',
      'leave.yearEndProcessing',
      'leave.compOffExpiry',
      'document.expiryCheck',
      'affiliation.probationCheck',
      'approval.slaCheck',
    ].every((code) => findJob(code) !== undefined),
  );
  check('every job says what it needs before it can run', JOBS.every((job) => job.parameters.length > 0));

  // ---------------------------------------------------------------------
  console.log('\n  2. Annual credit, and running it twice');

  const first = must(await runAnnualCredit(actor, year), 'annual credit');
  check('the first run succeeds', first.run.status === 'SUCCEEDED', first.run.status);
  check('and processes somebody', first.run.recordsProcessed > 0, String(first.run.recordsProcessed));

  const veteranCasual = await balanceFor(veteran.affiliationId, 'CL');
  const joinerCasual = await balanceFor(joiner.affiliationId, 'CL');
  check('a full-year employee is credited the whole entitlement', veteranCasual === 12, String(veteranCasual));
  check(
    'and a 16 February joiner 10.5, the policy’s own worked example (ASM-18)',
    joinerCasual === 10.5,
    String(joinerCasual),
  );

  const second = must(await runAnnualCredit(actor, year), 'annual credit, again');
  check('the second run also succeeds rather than erroring', second.run.status === 'SUCCEEDED', second.run.status);
  check(
    'it credits nobody',
    second.run.recordsProcessed === 0,
    `${String(second.run.recordsProcessed)} processed`,
  );
  check(
    'and says it skipped what it had already done',
    second.run.recordsSkipped >= first.run.recordsProcessed,
    `${String(second.run.recordsSkipped)} skipped`,
  );
  check(
    'the balance is unchanged',
    (await balanceFor(veteran.affiliationId, 'CL')) === veteranCasual,
  );
  check(
    'and the log names the reason rather than being silent',
    second.run.log.some((entry) => entry.message.includes('already credited')),
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. Monthly accrual');

  const march = must(await runMonthlyAccrual(actor, year, 2), 'march accrual');
  check('the month accrues', march.run.status === 'SUCCEEDED', march.run.status);

  const veteranEarned = await balanceFor(veteran.affiliationId, 'EL');
  const joinerEarned = await balanceFor(joiner.affiliationId, 'EL');
  check('teaching staff accrue earned leave', veteranEarned > 0, String(veteranEarned));
  check(
    'non-teaching staff accrue more, because their divisor is smaller (ASM-02)',
    joinerEarned > veteranEarned,
    `${String(veteranEarned)} teaching vs ${String(joinerEarned)} non-teaching`,
  );

  const marchAgain = must(await runMonthlyAccrual(actor, year, 2), 'march accrual, again');
  check('re-running the same month accrues nothing', marchAgain.run.recordsProcessed === 0);
  check(
    'and the balance holds',
    (await balanceFor(veteran.affiliationId, 'EL')) === veteranEarned,
  );

  const april = must(await runMonthlyAccrual(actor, year, 3), 'april accrual');
  check('a different month does accrue', april.run.recordsProcessed > 0);
  check(
    'and adds to the balance',
    (await balanceFor(veteran.affiliationId, 'EL')) > veteranEarned,
  );

  // ---------------------------------------------------------------------
  console.log('\n  4. Caps are applied at credit, not by lapsing afterwards (ASM-03)');

  // Push earned leave to just under its cap, then accrue again.
  const elType = await db.leaveType.findFirst({ where: { code: 'EL' } });
  const slType = await db.leaveType.findFirst({ where: { code: 'SL' } });
  if (elType === null || slType === null) throw new Error('EL or SL is not seeded.');

  const currentEl = await balanceFor(veteran.affiliationId, 'EL');
  must(
    await adjustBalance(actor, {
      affiliationId: veteran.affiliationId,
      leaveTypeId: elType.id,
      year,
      days: 120 - currentEl,
      reason: `${MARKER} pushing earned leave onto its cap`,
    }),
    'top up EL',
  );
  check('earned leave now sits exactly on its 120-day cap', (await balanceFor(veteran.affiliationId, 'EL')) === 120);

  const may = must(await runMonthlyAccrual(actor, year, 4), 'may accrual');
  const cappedEl = await balanceFor(veteran.affiliationId, 'EL');
  check('a further month accrues nothing past the cap', cappedEl === 120, String(cappedEl));
  check(
    'and the run log records what was withheld',
    may.run.log.some((entry) => entry.message.includes('withheld')),
    JSON.stringify(may.run.log.filter((entry) => entry.message.includes('withheld')).slice(0, 2)),
  );

  const withheldRows = must(
    await getLedger(actor, veteran.affiliationId, { leaveTypeId: elType.id, year }),
    'EL ledger',
  );
  check(
    'a CAP_WITHHELD row says what would have been credited',
    withheldRows.some((entry) => entry.transactionType === 'CAP_WITHHELD' && entry.days > 0),
  );
  check(
    'and it does not move the balance — it exists to say days were not given',
    withheldRows.filter((entry) => entry.transactionType === 'CAP_WITHHELD').every((entry) => entry.balanceAfter === 120),
  );

  // ---------------------------------------------------------------------
  console.log('\n  5. Reconciliation');

  const reconciled = must(await reconcileBalances(actor, year), 'reconciliation');
  check('every balance is checked against the ledger', reconciled.checked > 0, String(reconciled.checked));
  check(
    'and none of them disagrees',
    reconciled.discrepancies.length === 0,
    JSON.stringify(reconciled.discrepancies.slice(0, 3)),
  );

  // ---------------------------------------------------------------------
  console.log('\n  6. Year-end processing');

  // Sick leave above its cap, so the carry-forward has something to trim.
  must(
    await adjustBalance(actor, {
      affiliationId: veteran.affiliationId,
      leaveTypeId: slType.id,
      year,
      days: 34,
      reason: `${MARKER} sick leave above the accumulation cap`,
    }),
    'top up SL',
  );

  const casualBefore = await balanceFor(veteran.affiliationId, 'CL');
  const sickBefore = await balanceFor(veteran.affiliationId, 'SL');
  const sickAboveCap = Math.round((sickBefore - 30) * 100) / 100;
  check('casual leave has a balance to lose', casualBefore > 0, String(casualBefore));
  check('and sick leave sits above its cap', sickAboveCap > 0, `${String(sickBefore)} against a cap of 30`);

  const yearEnd = must(await runYearEndProcessing(actor, year), 'year end');
  check('the job succeeds', yearEnd.run.status === 'SUCCEEDED', yearEnd.run.status);

  check('casual leave lapses entirely', (await balanceFor(veteran.affiliationId, 'CL')) === 0);
  check(
    'sick leave carries forward within its 30-day cap',
    (await balanceFor(veteran.affiliationId, 'SL', year + 1)) === 30,
    String(await balanceFor(veteran.affiliationId, 'SL', year + 1)),
  );
  check(
    'earned leave carries forward within its 120-day cap',
    (await balanceFor(veteran.affiliationId, 'EL', year + 1)) === 120,
    String(await balanceFor(veteran.affiliationId, 'EL', year + 1)),
  );

  const closingLedger = must(
    await getLedger(actor, veteran.affiliationId, { leaveTypeId: slType.id, year }),
    'SL closing ledger',
  );
  check(
    `the ${String(sickAboveCap)} days above the sick leave cap lapse rather than vanish`,
    closingLedger.some((entry) => entry.transactionType === 'LAPSE' && entry.days === -sickAboveCap),
    JSON.stringify(closingLedger.map((entry) => `${entry.transactionType}:${String(entry.days)}`)),
  );

  const openingLedger = must(
    await getLedger(actor, veteran.affiliationId, { leaveTypeId: slType.id, year: year + 1 }),
    'SL opening ledger',
  );
  check(
    'and the new year opens with a row saying where the balance came from',
    openingLedger.some((entry) => entry.transactionType === 'OPENING' && entry.days === 30),
  );

  const yearEndAgain = must(await runYearEndProcessing(actor, year), 'year end, again');
  check('re-running year end closes nothing twice', yearEndAgain.run.recordsProcessed === 0);
  check(
    'and the carried balance is unchanged',
    (await balanceFor(veteran.affiliationId, 'SL', year + 1)) === 30,
  );

  const afterYearEnd = must(await reconcileBalances(actor, year), 'reconciliation after year end');
  check('reconciliation still reports nothing wrong', afterYearEnd.discrepancies.length === 0);

  // ---------------------------------------------------------------------
  console.log('\n  7. A manual adjustment needs a reason, and leaves a trail');

  const noReason = await adjustBalance(actor, {
    affiliationId: veteran.affiliationId,
    leaveTypeId: slType.id,
    year,
    days: 2,
    reason: '   ',
  });
  check('an adjustment with no reason is refused', isErr(noReason));

  const noDays = await adjustBalance(actor, {
    affiliationId: veteran.affiliationId,
    leaveTypeId: slType.id,
    year,
    days: 0,
    reason: `${MARKER} nothing at all`,
  });
  check('and so is an adjustment of nothing', isErr(noDays));

  const adjusted = must(
    await adjustBalance(actor, {
      affiliationId: veteran.affiliationId,
      leaveTypeId: slType.id,
      year,
      days: -3,
      reason: `${MARKER} corrected after a payroll query`,
    }),
    'adjustment',
  );
  check('a proper adjustment writes a ledger row carrying its reason', adjusted.reason?.includes(MARKER) === true);
  check('signed, so the balance is still a sum', adjusted.days === -3);

  const audit = must(await searchAuditLog(actor, { entityType: 'leave_ledger', pageSize: 50 }), 'audit');
  check(
    'and it appears in the audit log as well as the ledger',
    audit.data.some((entry) => entry.action === 'CREATE'),
  );

  // ---------------------------------------------------------------------
  console.log('\n  8. Every job runs, and records having run');

  const compOff = must(await runCompOffExpiry(actor, day('2026-12-31')), 'comp off expiry');
  check('comp-off expiry runs', compOff.run.status === 'SUCCEEDED', compOff.run.status);

  for (const job of JOBS.filter((candidate) => !candidate.code.startsWith('leave.'))) {
    const outcome = await job.run(actor, { withinDays: '30', asOf: '2026-07-01' });
    check(
      `${job.code} runs and records itself`,
      !isErr(outcome) && outcome.data.run.status !== 'FAILED',
      isErr(outcome) ? outcome.error.message : outcome.data.run.status,
    );
  }

  const runs = must(await getJobRuns(actor, { limit: 50 }), 'job runs');
  check('every run is on the record', runs.length >= 8, String(runs.length));
  check(
    'each with counts and a completion time',
    runs.every((run) => run.completedAt !== null),
  );
  check(
    'and the parameters it was given, so a re-run can be reproduced',
    runs.every((run) => run.parameters !== null),
  );
}

async function cleanup(): Promise<void> {
  const strayPeople = await db.person.findMany({
    where: { firstName: { startsWith: MARKER } },
    select: { id: true },
  });
  const peopleIds = [...new Set([...createdPeople, ...strayPeople.map((row) => row.id)])];

  const strayAffiliations = await db.affiliation.findMany({
    where: { personId: { in: peopleIds } },
    select: { id: true },
  });
  const affiliationIds = [...new Set([...createdAffiliations, ...strayAffiliations.map((row) => row.id)])];

  await db.leaveLedger.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.leaveBalance.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.employeeProfile.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliation.deleteMany({ where: { id: { in: affiliationIds } } });
  await db.person.deleteMany({ where: { id: { in: peopleIds } } });

  const strayUnits = await db.orgUnit.findMany({ where: { code: { startsWith: MARKER } }, select: { id: true } });
  const unitIds = [...new Set([...createdUnits, ...strayUnits.map((row) => row.id)])];
  await db.orgUnitHistory.deleteMany({ where: { orgUnitId: { in: unitIds } } });
  await db.orgUnit.deleteMany({ where: { id: { in: unitIds } } });

  await db.jobRun.deleteMany({ where: { startedAt: { gte: startedAt } } });
  await db.auditLog.deleteMany({ where: { occurredAt: { gte: startedAt } } });
  await db.notification.deleteMany({ where: { createdAt: { gte: startedAt } } });

  console.log('\n  Cleaned up.');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    failed += 1;
  })
  .finally(async () => {
    await cleanup().catch((error: unknown) => console.error(error));
    console.log(`\n${String(passed)} passed, ${String(failed)} failed.`);
    process.exitCode = failed === 0 ? 0 : 1;
    await db.$disconnect();
  });
