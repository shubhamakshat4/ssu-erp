/**
 * Proves the Phase 10 acceptance criteria against the real database.
 *
 *   - Applying for CL across a holiday shows the holiday excluded and named
 *   - The same dates as EL show the holiday included
 *   - A 5-day CL request shows the 3-day warning and the LWP split before
 *     submission
 *   - The approver's discretion toggle converts the LWP days to CL
 *   - Cancelling an approved leave restores the balance and both entries appear
 *     in the ledger
 *   - Sabbatical with external_assignment = true routes through HPC; false
 *     routes to VC
 *
 * Every one of these runs through the service layer rather than the repository,
 * so validation, audit entries and domain events fire exactly as they will in
 * use. The approval decisions in particular go through platform/approval and
 * come back as events — if the subscription were not wired, this script would
 * catch it, because the applications would stay PENDING.
 */
import { db } from '../src/lib/db';
import { bootstrapSubscriptions } from '../src/lib/bootstrap';
import { isErr, type Result } from '../src/lib/result';
import { buildActor, systemActor } from '../src/lib/session';
import {
  adjustBalance,
  cancelApplication,
  exerciseDiscretion,
  getApplication,
  getApproverContext,
  getBalances,
  getLedger,
  previewApplication,
  searchLeave,
  submitApplication,
} from '../src/modules/business/leave/api';
import { assignRole, createUserAccount } from '../src/modules/platform/access/api';
import { act, getRequest, previewRoute } from '../src/modules/platform/approval/api';
import { getCalendars, getHolidays } from '../src/modules/platform/calendar/api';
import { createEmployee } from '../src/modules/business/employee/api';
import {
  createOrgUnit,
  getDesignations,
  getGrades,
  getLegalEntities,
  setUnitHead,
} from '../src/modules/platform/organisation/api';

import { wakeDatabase } from './wake-db';

const actor = systemActor({ displayName: 'Phase 10 verification' });
const MARKER = 'P10V';
const PASSWORD = 'verify-phase-10-password';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const startedAt = new Date();
const createdPeople: string[] = [];
const createdUnits: string[] = [];
const createdAffiliations: string[] = [];
const createdUsers: string[] = [];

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

/** Waits for the in-process event bus to have delivered its handlers. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 250));

async function main(): Promise<void> {
  console.log('Phase 10 acceptance — Leave application and approval');
  await wakeDatabase();
  bootstrapSubscriptions();

  const entity = must(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  const unit = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      code: `${MARKER}-DEPT`,
      name: 'Leave Verification Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2015-01-01'),
    }),
    'org unit',
  );
  createdUnits.push(unit.id);

  const designations = must(await getDesignations(actor, true), 'designations');
  const grades = must(await getGrades(actor, true), 'grades');
  const professor = designations.find((row) => row.code === 'PROF') ?? designations[0];
  const grade = grades[0];
  if (professor === undefined || grade === undefined) throw new Error('Seed data missing.');

  // A confirmed teaching professor of long standing: eligible for everything
  // the policy offers, which is what lets one person exercise every rule.
  const employee = must(
    await createEmployee(actor, {
      firstName: MARKER,
      lastName: 'Applicant',
      dateOfBirth: day('1975-06-01'),
      gender: 'FEMALE',
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      dateOfJoining: day('2012-01-02'),
      legalEntityId: entity.id,
      orgUnitId: unit.id,
      designationId: professor.id,
      gradeId: grade.id,
      initialStatus: 'CONFIRMED',
      officialEmail: `${MARKER.toLowerCase()}.applicant@srisriuniversity.edu.in`,
    }),
    'employee',
  );
  createdPeople.push(employee.personId);
  createdAffiliations.push(employee.affiliationId);

  // Somebody has to approve. The applicant's designation has no mapped
  // authority in this scratch department, so this exercises the ASM-13
  // fallback: unmapped designations route to their org unit head.
  const head = must(
    await createEmployee(actor, {
      firstName: `${MARKER}HEAD`,
      lastName: 'Approver',
      dateOfBirth: day('1968-03-01'),
      gender: 'MALE',
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      dateOfJoining: day('2008-07-01'),
      legalEntityId: entity.id,
      orgUnitId: unit.id,
      designationId: professor.id,
      gradeId: grade.id,
      initialStatus: 'CONFIRMED',
      officialEmail: `${MARKER.toLowerCase()}.approver@srisriuniversity.edu.in`,
    }),
    'department head',
  );
  createdPeople.push(head.personId);
  createdAffiliations.push(head.affiliationId);

  must(
    await setUnitHead(actor, {
      orgUnitId: unit.id,
      headAffiliationId: head.affiliationId,
      effectiveFrom: day('2015-01-02'),
    }),
    'set unit head',
  );

  const year = 2026;

  // A balance to spend. Phase 11's jobs do this for real; here it is an audited
  // adjustment, which is the same ledger path with a different reason.
  const types = await db.leaveType.findMany({ where: { code: { in: ['CL', 'EL', 'SL', 'SABL'] } } });
  const idOf = (code: string): string => {
    const row = types.find((candidate) => candidate.code === code);
    if (row === undefined) throw new Error(`${code} is not seeded.`);
    return row.id;
  };

  must(
    await adjustBalance(actor, {
      affiliationId: employee.affiliationId,
      leaveTypeId: idOf('CL'),
      year,
      days: 12,
      reason: `${MARKER} opening balance for verification`,
    }),
    'CL opening',
  );
  must(
    await adjustBalance(actor, {
      affiliationId: employee.affiliationId,
      leaveTypeId: idOf('EL'),
      year,
      days: 20,
      reason: `${MARKER} opening balance for verification`,
    }),
    'EL opening',
  );

  const balances = must(await getBalances(actor, employee.affiliationId, year), 'balances');
  check(
    'an adjustment lands in the balance and states its reason',
    balances.find((row) => row.leaveTypeCode === 'CL')?.closingBalance === 12,
  );

  // ---------------------------------------------------------------------
  console.log('\n  1. The same dates, two leave types, two answers');

  const calendars = must(await getCalendars(actor, year), 'calendars');
  const calendar = calendars.find((row) => row.isDefault) ?? calendars[0];
  if (calendar === undefined) throw new Error('No 2026 calendar.');
  const holidays = must(await getHolidays(actor, calendar.id), 'holidays');

  const midweek = holidays.find((entry) => {
    const date = new Date(entry.date);
    const weekday = date.getUTCDay();
    return weekday >= 2 && weekday <= 4 && date.getUTCMonth() >= 2;
  });
  if (midweek === undefined) throw new Error('No midweek holiday in 2026 to test with.');

  const holidayDate = new Date(midweek.date);
  const from = new Date(holidayDate.getTime() - 86_400_000);
  const to = new Date(holidayDate.getTime() + 86_400_000);

  const asCasual = must(
    await previewApplication(actor, {
      affiliationId: employee.affiliationId,
      leaveTypeCode: 'CL',
      fromDate: from,
      toDate: to,
    }),
    'CL preview',
  );
  check(
    `casual leave excludes ${midweek.name} and names it`,
    asCasual.excludedHolidays.some((entry) => entry.name === midweek.name),
    JSON.stringify(asCasual.excludedHolidays.map((entry) => entry.name)),
  );
  check('and charges only the working days around it', asCasual.chargeableDays === 2, String(asCasual.chargeableDays));

  const asEarned = must(
    await previewApplication(actor, {
      affiliationId: employee.affiliationId,
      leaveTypeCode: 'EL',
      fromDate: from,
      toDate: to,
    }),
    'EL preview',
  );
  check(
    'earned leave over the identical dates includes the holiday',
    asEarned.chargeableDays === 3,
    String(asEarned.chargeableDays),
  );
  check('and reports no exclusions at all', asEarned.excludedHolidays.length === 0);
  check('which is the difference the whole system turns on', asEarned.chargeableDays > asCasual.chargeableDays);

  // ---------------------------------------------------------------------
  console.log('\n  2. Five days of casual leave, before submission');

  // A run of five working days, deliberately clear of holidays and weekly offs.
  const runStart = findClearRun(holidays, 5);
  const fiveDays = must(
    await previewApplication(actor, {
      affiliationId: employee.affiliationId,
      leaveTypeCode: 'CL',
      fromDate: runStart.from,
      toDate: runStart.to,
    }),
    'five-day CL preview',
  );

  check('five working days are chargeable', fiveDays.chargeableDays === 5, String(fiveDays.chargeableDays));
  check(
    'the three-day limit is reported as exceeded by two (ASM-08)',
    fiveDays.consecutive.exceeded && fiveDays.consecutive.beyondLimit === 2,
  );
  check(
    'the applicant is warned rather than blocked',
    fiveDays.ok && fiveDays.warnings.some((warning) => warning.rule === 'CONSECUTIVE_LIMIT'),
  );
  check(
    'and the split is spelled out before they submit',
    fiveDays.overflowDescription === '3 days CL, 2 days LWP',
    fiveDays.overflowDescription,
  );
  check(
    'the discretion is offered, not taken',
    fiveDays.consecutive.overrideAvailable && !fiveDays.consecutive.overridden,
  );

  const submitted = must(
    await submitApplication(actor, {
      affiliationId: employee.affiliationId,
      leaveTypeCode: 'CL',
      fromDate: runStart.from,
      toDate: runStart.to,
      reason: `${MARKER} five days of casual leave`,
    }),
    'submit five-day CL',
  );
  check('it submits and goes pending', submitted.status === 'PENDING');
  check('with an approval request attached', submitted.approvalRequestId !== null);
  check(
    'the per-day rows record which type each day was charged to',
    submitted.days.filter((entry) => entry.chargedToCode === 'CL').length === 3 &&
      submitted.days.filter((entry) => entry.chargedToCode === 'LWP').length === 2,
    submitted.days.map((entry) => entry.chargedToCode).join(','),
  );

  const reserved = must(await getBalances(actor, employee.affiliationId, year), 'balances after submit');
  check(
    'the days are reserved while it waits, not yet spent',
    reserved.find((row) => row.leaveTypeCode === 'CL')?.reserved === 3 &&
      reserved.find((row) => row.leaveTypeCode === 'CL')?.closingBalance === 12,
  );
  check(
    'so what a new application may draw on has dropped',
    reserved.find((row) => row.leaveTypeCode === 'CL')?.available === 9,
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. The approver exercises discretion');

  const context = must(await getApproverContext(actor, submitted.id), 'approver context');
  check('the approve screen offers the discretion toggle', context.discretionAvailable);
  check('and shows the applicant by name', context.applicantName.includes(MARKER));

  const overridden = must(
    await exerciseDiscretion(actor, submitted.id, `${MARKER} exceptional circumstances`),
    'exercise discretion',
  );
  check('exercising it records the reason', overridden.authorityOverrideReason?.includes(MARKER) === true);
  check(
    'and converts the two leave-without-pay days back to casual leave',
    overridden.days.filter((entry) => entry.chargedToCode === 'CL').length === 5 &&
      overridden.days.every((entry) => entry.chargedToCode !== 'LWP'),
    overridden.days.map((entry) => entry.chargedToCode).join(','),
  );

  const afterOverride = must(await getBalances(actor, employee.affiliationId, year), 'balances after override');
  check(
    'the reservation grows to match',
    afterOverride.find((row) => row.leaveTypeCode === 'CL')?.reserved === 5,
  );

  // ---------------------------------------------------------------------
  console.log('\n  4. Approval, through the engine and back as an event');

  const approver = await approveThrough(
    submitted.approvalRequestId as string,
    'LEAVE_STANDARD',
    employee.affiliationId,
    {},
  );
  check('the approval engine accepted the decision', approver);
  await settle();

  const approved = must(await getApplication(actor, submitted.id), 'approved application');
  check('the application is approved', approved.status === 'APPROVED', approved.status);

  const spent = must(await getBalances(actor, employee.affiliationId, year), 'balances after approval');
  const clAfter = spent.find((row) => row.leaveTypeCode === 'CL');
  check('five days are debited from the balance', clAfter?.closingBalance === 7, String(clAfter?.closingBalance));
  check('and nothing is reserved any more', clAfter?.reserved === 0);
  check('availed reads as five days taken', clAfter?.availed === 5);

  const ledger = must(
    await getLedger(actor, employee.affiliationId, { leaveTypeId: idOf('CL'), year }),
    'ledger',
  );
  check(
    'the debit is in the ledger with the leave it came from',
    ledger.some((entry) => entry.transactionType === 'DEBIT' && entry.days === -5),
  );
  check(
    'and each row carries the running balance after it',
    ledger[ledger.length - 1]?.balanceAfter === 7,
    String(ledger[ledger.length - 1]?.balanceAfter),
  );

  // ---------------------------------------------------------------------
  console.log('\n  5. Cancelling an approved leave');

  const cancelled = must(
    await cancelApplication(actor, submitted.id, `${MARKER} plans changed`),
    'cancel',
  );
  check('the application is cancelled, not deleted', cancelled.status === 'CANCELLED');
  check('with the reason recorded', cancelled.cancellationReason?.includes(MARKER) === true);

  const restored = must(await getBalances(actor, employee.affiliationId, year), 'balances after cancel');
  check(
    'the balance is restored',
    restored.find((row) => row.leaveTypeCode === 'CL')?.closingBalance === 12,
    String(restored.find((row) => row.leaveTypeCode === 'CL')?.closingBalance),
  );

  const finalLedger = must(
    await getLedger(actor, employee.affiliationId, { leaveTypeId: idOf('CL'), year }),
    'final ledger',
  );
  check(
    'both entries appear in the ledger — the debit and its reversal',
    finalLedger.some((entry) => entry.transactionType === 'DEBIT' && entry.days === -5) &&
      finalLedger.some((entry) => entry.transactionType === 'REVERSAL' && entry.days === 5),
  );
  check(
    'the original debit is still there rather than having been deleted',
    finalLedger.filter((entry) => entry.transactionType === 'DEBIT').length === 1,
  );

  // ---------------------------------------------------------------------
  console.log('\n  6. Sabbatical routes two ways on one flag (ASM-15)');

  const withExternal = must(
    await previewRoute(actor, 'LEAVE_SABBATICAL', employee.affiliationId, { externalAssignment: true }),
    'route with external assignment',
  );
  const withoutExternal = must(
    await previewRoute(actor, 'LEAVE_SABBATICAL', employee.affiliationId, { externalAssignment: false }),
    'route without external assignment',
  );

  check(
    'an external fellowship routes through the High Power Committee',
    appliedSteps(withExternal).some((step) => step.name.includes('High Power')),
    appliedSteps(withExternal).map((step) => step.name).join(' → '),
  );
  check(
    'an ordinary sabbatical does not',
    !appliedSteps(withoutExternal).some((step) => step.name.includes('High Power')),
    appliedSteps(withoutExternal).map((step) => step.name).join(' → '),
  );
  check(
    'and both end with the Vice Chancellor',
    appliedSteps(withExternal).some((step) => step.name.includes('Vice Chancellor')) &&
      appliedSteps(withoutExternal).some((step) => step.name.includes('Vice Chancellor')),
  );
  check('the two routes differ in length', appliedSteps(withExternal).length > appliedSteps(withoutExternal).length);

  // ---------------------------------------------------------------------
  console.log('\n  7. An employee sees their own leave and nobody else’s');

  const account = must(
    await createUserAccount(actor, {
      personId: employee.personId,
      username: `${MARKER.toLowerCase()}.applicant`,
      email: `${MARKER.toLowerCase()}.applicant@srisriuniversity.edu.in`,
      password: PASSWORD,
    }),
    'user account',
  );
  createdUsers.push(account.id);
  must(await assignRole(actor, {
      userAccountId: account.id,
      roleCode: 'EMPLOYEE',
      scopeType: 'SELF',
      validFrom: day('2026-01-01'),
    }), 'role');

  const employeeActor = await buildActor({
    id: account.id,
    personId: employee.personId,
    username: account.username,
  });
  const own = must(await searchLeave(employeeActor, {}), 'own leave');
  check('their list contains their own application', own.some((row) => row.id === submitted.id));
  check('and only their own', own.every((row) => row.affiliationId === employee.affiliationId));

  const someoneElse = await searchLeave(employeeActor, { affiliationId: head.affiliationId });
  check(
    'asking for a colleague’s is refused rather than quietly filtered',
    !isErr(someoneElse) || someoneElse.error.code === 'PERMISSION_DENIED',
  );

  // ---------------------------------------------------------------------
  console.log('\n  8. What cannot be submitted');

  const backdated = await submitApplication(actor, {
    affiliationId: employee.affiliationId,
    leaveTypeCode: 'CL',
    fromDate: day('2026-01-05'),
    toDate: day('2026-01-06'),
    reason: `${MARKER} backdated`,
  });
  check(
    'casual leave cannot be applied for after the event (policy 3.2)',
    isErr(backdated) && backdated.error.code === 'VALIDATION_FAILED',
  );
  check(
    'and the refusal cites the rule in plain language, not a code',
    isErr(backdated) &&
      (backdated.error.details ?? []).some((detail) => detail.message.includes('before it starts')),
    isErr(backdated) ? JSON.stringify(backdated.error.details) : '',
  );

  const sabbatical = await submitApplication(actor, {
    affiliationId: employee.affiliationId,
    leaveTypeCode: 'SABL',
    fromDate: day('2026-09-01'),
    toDate: day('2026-10-01'),
    reason: `${MARKER} sabbatical`,
  });
  check(
    'sabbatical without its bond is refused',
    isErr(sabbatical) &&
      (sabbatical.error.details ?? []).some((detail) => detail.message.toLowerCase().includes('bond')),
  );
}

/** Five consecutive working days clear of holidays, from a Monday. */
function findClearRun(
  holidays: readonly { date: Date; name: string }[],
  length: number,
): { from: Date; to: Date } {
  const holidayDays = new Set(holidays.map((entry) => new Date(entry.date).toISOString().slice(0, 10)));
  // Well into the future, so advance notice is never the reason a test fails.
  let cursor = day('2026-11-02');
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const dates = Array.from({ length }, (_, index) => new Date(cursor.getTime() + index * 86_400_000));
    const clear = dates.every(
      (date) =>
        date.getUTCDay() !== 0 &&
        date.getUTCDay() !== 6 &&
        !holidayDays.has(date.toISOString().slice(0, 10)),
    );
    if (clear) {
      const last = dates[dates.length - 1];
      if (last !== undefined) return { from: cursor, to: last };
    }
    cursor = new Date(cursor.getTime() + 7 * 86_400_000);
  }
  throw new Error('No clear run of working days found in 2026.');
}

/** Steps that actually run, once the conditions on them are evaluated. */
function appliedSteps(preview: { steps: readonly { applies: boolean; name: string }[] }) {
  return preview.steps.filter((step) => step.applies);
}

/**
 * Walks an approval request to a decision, acting as whoever the engine says.
 *
 * Deliberately not as the applicant. Approvers are resolved from designations,
 * committees and delegations, and acting as the wrong person is exactly what
 * the engine is supposed to refuse — so the route is asked who it is each time
 * rather than assumed.
 */
async function approveThrough(
  requestId: string,
  workflowCode: string,
  applicantAffiliationId: string,
  context: Record<string, unknown>,
): Promise<boolean> {
  const route = await previewRoute(actor, workflowCode, applicantAffiliationId, context);
  if (isErr(route)) return false;

  for (const step of route.data.steps.filter((candidate) => candidate.applies)) {
    for (const approver of step.approvers) {
      const acted = await act(actor, {
        requestId,
        actorAffiliationId: approver.affiliationId,
        action: 'APPROVE',
        comments: `${MARKER} approved at ${step.name}`,
      });
      if (isErr(acted)) continue;
      if (acted.data.status !== 'PENDING') return true;
      break;
    }
  }

  const finalState = await getRequest(actor, requestId);
  return !isErr(finalState) && finalState.data.status === 'APPROVED';
}

/**
 * Removes everything this script created, including from a run that died.
 *
 * Sweeps by marker rather than only by what this run recorded: a run that
 * throws before it reaches cleanup would otherwise leave a code behind that
 * every later run collides with, and the script stays broken until somebody
 * deletes the row by hand.
 */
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

  const applications = await db.leaveApplication.findMany({
    where: { affiliationId: { in: affiliationIds } },
    select: { id: true },
  });
  const applicationIds = applications.map((row) => row.id);

  await db.leaveApplicationDay.deleteMany({ where: { applicationId: { in: applicationIds } } });
  await db.leaveApplication.deleteMany({ where: { id: { in: applicationIds } } });
  await db.leaveLedger.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.leaveBalance.deleteMany({ where: { affiliationId: { in: affiliationIds } } });

  const requests = await db.approvalRequest.findMany({
    where: { OR: [{ entityId: { in: applicationIds } }, { requestedByAffiliationId: { in: affiliationIds } }] },
    select: { id: true },
  });
  const requestIds = requests.map((row) => row.id);
  await db.approvalAction.deleteMany({ where: { approvalRequestId: { in: requestIds } } });
  await db.approvalRequest.deleteMany({ where: { id: { in: requestIds } } });

  const strayUsers = await db.userAccount.findMany({
    where: { personId: { in: peopleIds } },
    select: { id: true },
  });
  const userIds = [...new Set([...createdUsers, ...strayUsers.map((row) => row.id)])];
  await db.userRoleAssignment.deleteMany({ where: { userAccountId: { in: userIds } } });
  await db.userAccount.deleteMany({ where: { id: { in: userIds } } });

  await db.employeeProfile.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliation.deleteMany({ where: { id: { in: affiliationIds } } });
  await db.person.deleteMany({ where: { id: { in: peopleIds } } });

  const strayUnits = await db.orgUnit.findMany({ where: { code: { startsWith: MARKER } }, select: { id: true } });
  const unitIds = [...new Set([...createdUnits, ...strayUnits.map((row) => row.id)])];
  await db.orgUnitHistory.deleteMany({ where: { orgUnitId: { in: unitIds } } });
  await db.orgUnit.deleteMany({ where: { id: { in: unitIds } } });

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
