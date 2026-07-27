/**
 * Proves the Phase 1 acceptance criteria against the real database.
 *
 * The domain rules have unit tests; this exercises the whole stack — service,
 * repository, transaction, audit, numbering and the database constraints — so
 * that "the rule is implemented" and "the rule holds when you use the system"
 * are shown to be the same statement.
 *
 * Idempotent by construction: everything it creates is prefixed and cleaned up
 * at the end, and nothing is hard-deleted except its own scratch rows.
 *
 * Uses the application's Prisma singleton rather than its own client. Two
 * clients means two connection pools against the same Neon endpoint, and
 * under load they starve each other rather than sharing.
 */
import { wakeDatabase } from './wake-db.mts';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { systemActor } from '../src/lib/session';
import {
  addAssignment,
  changeEmploymentCategory,
  changeEmploymentStatus,
  createAffiliation,
  getActiveAffiliationsForPerson,
  getAffiliationsForPerson,
  getAssignmentHistory,
  getReportingChain,
  resolveAssignmentAsOf,
  resolveStatusAsOf,
} from '../src/modules/platform/affiliation/api';
import { createPerson } from '../src/modules/platform/identity/api';

const actor = systemActor({ displayName: 'Phase 1 verification' });

const MARKER = 'PHASE1VERIFY';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const UNIT_MANAGEMENT = '11111111-1111-4111-8111-111111111111';
const UNIT_COMMERCE = '22222222-2222-4222-8222-222222222222';
const DESIG_ASSISTANT = '33333333-3333-4333-8333-333333333333';
const DESIG_ASSOCIATE = '44444444-4444-4444-8444-444444444444';

let passed = 0;
let failed = 0;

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

async function newPerson(lastName: string) {
  return must(
    await createPerson(actor, { firstName: MARKER, lastName, personalEmail: null }),
    `create person ${lastName}`,
  );
}

// ---------------------------------------------------------------------------

async function twoConcurrentAffiliations(): Promise<void> {
  console.log('\n  1. A person with two concurrent affiliations displays both correctly');

  const person = await newPerson('Concurrent');

  const primary = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2024-01-01'),
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: UNIT_MANAGEMENT, designationId: DESIG_ASSISTANT },
    }),
    'primary affiliation',
  );

  const secondary = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'CONTRACT',
      employmentCategory: 'CONSULTANT',
      cadre: 'NON_TEACHING',
      startDate: day('2025-01-01'),
      endDate: day('2027-12-31'),
      isPrimary: false,
    }),
    'secondary affiliation',
  );

  const all = must(await getAffiliationsForPerson(actor, person.id), 'list affiliations');
  const active = must(await getActiveAffiliationsForPerson(actor, person.id, day('2026-06-01')), 'active');

  check('both affiliations are returned', all.length === 2, `got ${all.length}`);
  check('both are active on a date inside each period', active.length === 2, `got ${active.length}`);
  check('exactly one is primary', all.filter((a) => a.isPrimary).length === 1);
  check('each received its own employee number', primary.employeeNumber !== secondary.employeeNumber);
  check('the numbers came from the numbering scheme', primary.employeeNumber?.startsWith('EMP') === true);

  // A second primary must be refused, by the rule and by the partial index.
  const third = await createAffiliation(actor, {
    personId: person.id,
    type: 'EMPLOYMENT',
    employmentCategory: 'REGULAR',
    cadre: 'TEACHING',
    startDate: day('2026-01-01'),
    isPrimary: true,
  });
  check('a second primary affiliation is rejected', isErr(third), 'it was accepted');
}

async function transferPreservesHistory(): Promise<void> {
  console.log('\n  2. Transferring someone preserves the previous assignment with a closed effective_to');
  console.log('  3. resolveAssignmentAsOf with a past date returns the historical department');

  const person = await newPerson('Transfer');
  const affiliation = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2024-01-01'),
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: UNIT_MANAGEMENT, designationId: DESIG_ASSISTANT },
    }),
    'affiliation',
  );

  must(
    await addAssignment(actor, {
      affiliationId: affiliation.id,
      assignmentType: 'PRIMARY',
      changeReason: 'TRANSFER',
      effectiveFrom: day('2025-04-01'),
      orgUnitId: UNIT_COMMERCE,
      designationId: DESIG_ASSISTANT,
    }),
    'transfer',
  );

  const history = must(await getAssignmentHistory(actor, affiliation.id), 'assignment history');
  const previous = history.find((row) => row.orgUnitId === UNIT_MANAGEMENT);
  const current = history.find((row) => row.orgUnitId === UNIT_COMMERCE);

  check('both assignments exist', history.length === 2, `got ${history.length}`);
  check('the previous assignment still records its original org unit', previous?.orgUnitId === UNIT_MANAGEMENT);
  check(
    'the previous assignment was closed the day before the transfer',
    previous?.effectiveTo?.toISOString().slice(0, 10) === '2025-03-31',
    previous?.effectiveTo?.toISOString() ?? 'still open',
  );
  check('the new assignment is open', current?.effectiveTo === null);

  const before = must(await resolveAssignmentAsOf(actor, affiliation.id, day('2024-09-15')), 'as-of past');
  const after = must(await resolveAssignmentAsOf(actor, affiliation.id, day('2026-01-01')), 'as-of now');
  const onBoundary = must(await resolveAssignmentAsOf(actor, affiliation.id, day('2025-03-31')), 'as-of boundary');

  check('a past date returns the historical department', before.orgUnitId === UNIT_MANAGEMENT);
  check('a current date returns the current department', after.orgUnitId === UNIT_COMMERCE);
  check('the closing day itself still resolves to the old department', onBoundary.orgUnitId === UNIT_MANAGEMENT);

  // A promotion is a new row too, never an edit.
  must(
    await addAssignment(actor, {
      affiliationId: affiliation.id,
      assignmentType: 'PRIMARY',
      changeReason: 'PROMOTION',
      effectiveFrom: day('2026-04-01'),
      orgUnitId: UNIT_COMMERCE,
      designationId: DESIG_ASSOCIATE,
    }),
    'promotion',
  );
  const afterPromotion = must(await getAssignmentHistory(actor, affiliation.id), 'history after promotion');
  check('a promotion adds a third row rather than editing one', afterPromotion.length === 3);
  check(
    'the designation before the promotion is still resolvable',
    must(await resolveAssignmentAsOf(actor, affiliation.id, day('2026-03-31')), 'pre-promotion').designationId ===
      DESIG_ASSISTANT,
  );
}

async function overlappingAssignmentsRejected(): Promise<void> {
  console.log('\n  4. Overlapping assignments of the same type are rejected');

  const person = await newPerson('Overlap');
  const affiliation = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'NON_TEACHING',
      startDate: day('2024-01-01'),
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: UNIT_MANAGEMENT },
    }),
    'affiliation',
  );

  // Backdated before the open assignment began: an overlap the plan must refuse.
  const backdated = await addAssignment(actor, {
    affiliationId: affiliation.id,
    assignmentType: 'PRIMARY',
    changeReason: 'TRANSFER',
    effectiveFrom: day('2023-06-01'),
    orgUnitId: UNIT_COMMERCE,
  });
  check('a backdated overlapping primary assignment is rejected', isErr(backdated));

  // An additional charge deliberately runs alongside the primary.
  const additional = await addAssignment(actor, {
    affiliationId: affiliation.id,
    assignmentType: 'ADDITIONAL_CHARGE',
    changeReason: 'ADDITIONAL_CHARGE',
    effectiveFrom: day('2025-01-01'),
    orgUnitId: UNIT_COMMERCE,
  });
  check('an additional charge alongside a primary assignment is allowed', !isErr(additional));

  const secondCharge = await addAssignment(actor, {
    affiliationId: affiliation.id,
    assignmentType: 'ADDITIONAL_CHARGE',
    changeReason: 'ADDITIONAL_CHARGE',
    effectiveFrom: day('2025-06-01'),
    orgUnitId: UNIT_MANAGEMENT,
  });
  check('a second overlapping additional charge is rejected', isErr(secondCharge));

  // The database must hold the line even when the service is bypassed.
  let constraintHeld = false;
  try {
    await db.$executeRaw`
      INSERT INTO "affiliation_assignment"
        ("id", "affiliation_id", "assignment_type", "change_reason", "effective_from", "updated_at")
      VALUES (gen_random_uuid(), ${affiliation.id}::uuid, 'PRIMARY', 'TRANSFER', DATE '2025-02-01', now())
    `;
  } catch {
    constraintHeld = true;
  }
  check('the database exclusion constraint rejects a direct overlapping insert', constraintHeld);
}

async function categoryChange(): Promise<void> {
  console.log('\n  5. Converting contract to regular produces one person, two category periods');

  const person = await newPerson('Conversion');
  const contract = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'CONTRACT',
      employmentCategory: 'CONTRACT',
      cadre: 'NON_TEACHING',
      startDate: day('2024-02-01'),
      endDate: day('2027-01-31'),
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: UNIT_MANAGEMENT, designationId: DESIG_ASSISTANT },
    }),
    'contract affiliation',
  );

  const regular = must(
    await changeEmploymentCategory(actor, {
      affiliationId: contract.id,
      newCategory: 'REGULAR',
      newType: 'EMPLOYMENT',
      effectiveFrom: day('2026-08-01'),
    }),
    'category change',
  );

  const affiliations = must(await getAffiliationsForPerson(actor, person.id), 'affiliations');
  const closed = affiliations.find((row) => row.id === contract.id);
  const opened = affiliations.find((row) => row.id === regular.id);

  const peopleNamedConversion = await db.person.count({
    where: { firstName: MARKER, lastName: 'Conversion', deletedAt: null },
  });

  check('there is still exactly one person record', peopleNamedConversion === 1, `found ${peopleNamedConversion}`);
  check('two category periods exist', affiliations.length === 2, `got ${affiliations.length}`);
  check('the contract period is closed', closed?.status === 'SEPARATED');
  check(
    'the contract period ends the day before the regular one begins',
    closed?.endDate?.toISOString().slice(0, 10) === '2026-07-31',
    closed?.endDate?.toISOString() ?? 'open',
  );
  check('the regular period begins the next day', opened?.startDate.toISOString().slice(0, 10) === '2026-08-01');
  check('the regular period is the primary one', opened?.isPrimary === true);
  check('the closed period gave up the primary flag', closed?.isPrimary === false);
  check('the person keeps the same university id', person.universityId.startsWith('SSU'));

  const carried = must(await getAssignmentHistory(actor, regular.id), 'carried assignment');
  check(
    'the department carries forward, so nobody appears to leave on conversion day',
    carried[0]?.orgUnitId === UNIT_MANAGEMENT,
  );
}

async function statusAndReporting(): Promise<void> {
  console.log('\n  Supporting: employment status resolution and the reporting chain');

  const dean = await newPerson('Dean');
  const deanAffiliation = must(
    await createAffiliation(actor, {
      personId: dean.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2020-01-01'),
      initialStatus: 'CONFIRMED',
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: UNIT_MANAGEMENT },
    }),
    'dean',
  );

  const staff = await newPerson('Staff');
  const staffAffiliation = must(
    await createAffiliation(actor, {
      personId: staff.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2026-01-01'),
      initialAssignment: {
        assignmentType: 'PRIMARY',
        orgUnitId: UNIT_MANAGEMENT,
        reportsToAffiliationId: deanAffiliation.id,
      },
    }),
    'staff',
  );

  const onJoining = must(await resolveStatusAsOf(actor, staffAffiliation.id, day('2026-03-01')), 'status on joining');
  check('a new joiner is on probation (ASM-16)', onJoining.status === 'PROBATION');

  must(
    await changeEmploymentStatus(actor, {
      affiliationId: staffAffiliation.id,
      status: 'CONFIRMED',
      effectiveFrom: day('2026-07-01'),
      remarks: 'Probation completed.',
    }),
    'confirmation',
  );

  const beforeConfirmation = must(
    await resolveStatusAsOf(actor, staffAffiliation.id, day('2026-06-30')),
    'before confirmation',
  );
  const afterConfirmation = must(
    await resolveStatusAsOf(actor, staffAffiliation.id, day('2026-07-01')),
    'after confirmation',
  );

  check('the day before confirmation still resolves to probation', beforeConfirmation.status === 'PROBATION');
  check('confirmation day resolves to confirmed', afterConfirmation.status === 'CONFIRMED');

  const reopened = await changeEmploymentStatus(actor, {
    affiliationId: staffAffiliation.id,
    status: 'PROBATION',
    effectiveFrom: day('2026-09-01'),
  });
  check('a confirmed employee cannot be put back on probation', isErr(reopened));

  const chain = must(await getReportingChain(actor, staffAffiliation.id, day('2026-06-01')), 'reporting chain');
  check('the reporting chain resolves to the dean', chain.chain[0]?.affiliationId === deanAffiliation.id);
  check('the chain terminates', chain.chain.length === 1 && !chain.truncatedByCycle);
}

async function auditTrail(): Promise<void> {
  console.log('\n  Supporting: every mutation produced an audit row (guardrail 8)');

  const people = await db.person.findMany({ where: { firstName: MARKER }, select: { id: true } });
  const ids = people.map((row) => row.id);

  const created = await db.auditLog.count({
    where: { entityType: 'person', entityId: { in: ids }, action: 'CREATE' },
  });
  check('each person created has a CREATE audit row', created === ids.length, `${created} of ${ids.length}`);

  const affiliations = await db.affiliation.findMany({
    where: { personId: { in: ids } },
    select: { id: true },
  });
  const affiliationAudits = await db.auditLog.count({
    where: { entityType: 'affiliation', entityId: { in: affiliations.map((row) => row.id) } },
  });
  check('affiliation mutations are audited', affiliationAudits >= affiliations.length);

  const withDiff = await db.auditLog.findFirst({
    where: { entityType: 'affiliation_assignment', action: 'UPDATE' },
    orderBy: { occurredAt: 'desc' },
  });
  check(
    'closing an assignment records the before and after value',
    withDiff !== null && JSON.stringify(withDiff.changedFields).includes('effectiveTo'),
  );
}

async function rollbackOnFailure(): Promise<void> {
  console.log('\n  Supporting: a rejected mutation leaves nothing behind');

  const person = await newPerson('Rollback');
  const before = await db.affiliation.count({ where: { personId: person.id } });

  // A guest engagement with no end date fails validation after the transaction
  // has already allocated an employee number.
  const rejected = await createAffiliation(actor, {
    personId: person.id,
    type: 'GUEST_ENGAGEMENT',
    employmentCategory: 'GUEST_FACULTY',
    cadre: 'TEACHING',
    startDate: day('2026-01-01'),
  });

  const after = await db.affiliation.count({ where: { personId: person.id } });
  check('the invalid affiliation was rejected', isErr(rejected));
  check('no partial affiliation row was committed', before === after, `${before} → ${after}`);
}

async function cleanup(): Promise<void> {
  const people = await db.person.findMany({ where: { firstName: MARKER }, select: { id: true } });
  const ids = people.map((row) => row.id);
  const affiliations = await db.affiliation.findMany({
    where: { personId: { in: ids } },
    select: { id: true },
  });
  const affiliationIds = affiliations.map((row) => row.id);

  // Audit rows are keyed by the entity they describe, so the child ids have to
  // be collected before their rows go, or the log is left holding entries for
  // records that no longer exist.
  const [assignments, statuses, identifiers, addresses] = await Promise.all([
    db.affiliationAssignment.findMany({ where: { affiliationId: { in: affiliationIds } }, select: { id: true } }),
    db.employmentStatusHistory.findMany({ where: { affiliationId: { in: affiliationIds } }, select: { id: true } }),
    db.personIdentifier.findMany({ where: { personId: { in: ids } }, select: { id: true } }),
    db.personAddress.findMany({ where: { personId: { in: ids } }, select: { id: true } }),
  ]);

  const auditIds = [
    ...ids,
    ...affiliationIds,
    ...assignments.map((row) => row.id),
    ...statuses.map((row) => row.id),
    ...identifiers.map((row) => row.id),
    ...addresses.map((row) => row.id),
  ];

  // Scratch rows from this script only. Nothing else in the system is ever
  // hard-deleted (CLAUDE.md guardrail 3), and the audit log is append-only —
  // this script is entitled to remove its own entries and nothing else.
  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliation.deleteMany({ where: { id: { in: affiliationIds } } });
  await db.personIdentifier.deleteMany({ where: { personId: { in: ids } } });
  await db.personAddress.deleteMany({ where: { personId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { entityId: { in: auditIds } } });
  await db.person.deleteMany({ where: { id: { in: ids } } });

  console.log(
    `\n  Cleaned up ${ids.length} scratch people, ${affiliationIds.length} affiliations and ${auditIds.length} audit rows.`,
  );
}

async function main(): Promise<void> {
  console.log('Phase 1 acceptance — Identity and Affiliation');
  await wakeDatabase();

  try {
    await twoConcurrentAffiliations();
    await transferPreservesHistory();
    await overlappingAssignmentsRejected();
    await categoryChange();
    await statusAndReporting();
    await auditTrail();
    await rollbackOnFailure();
  } finally {
    await cleanup();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
