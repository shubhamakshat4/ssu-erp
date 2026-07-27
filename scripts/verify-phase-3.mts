/**
 * Proves the Phase 3 acceptance criteria against the real database.
 *
 *   - A HOD-scoped user querying people returns only their unit and descendants
 *   - The same user hitting another unit's record by direct URL gets refused
 *   - An employee sees only their own record
 *   - Aadhaar is masked for HR_EXECUTIVE and unmasked for HR_MANAGER
 *   - Each unmask produces an audit row
 *
 * Uses the application's Prisma singleton rather than its own client. Two
 * clients means two connection pools against the same Neon endpoint, and
 * under load they starve each other rather than sharing.
 */
import { wakeDatabase } from './wake-db.mts';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { buildActor, systemActor } from '../src/lib/session';
import {
  assignRole,
  authenticate,
  createUserAccount,
  scopeFor,
  PERMISSIONS,
  type Actor,
} from '../src/modules/platform/access/api';
import { createAffiliation } from '../src/modules/platform/affiliation/api';
import { addIdentifier, createPerson, getIdentifiers, getPerson, searchPersons } from '../src/modules/platform/identity/api';
import { createOrgUnit, getLegalEntities } from '../src/modules/platform/organisation/api';

const system = systemActor({ displayName: 'Phase 3 verification' });

const MARKER = 'P3V';
const PASSWORD = 'verify-phase-3-password';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const createdUnits: string[] = [];
const createdPeople: string[] = [];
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

async function makeStaff(lastName: string, orgUnitId: string) {
  const person = must(await createPerson(system, { firstName: MARKER, lastName }), `person ${lastName}`);
  createdPeople.push(person.id);

  const affiliation = must(
    await createAffiliation(system, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2024-01-01'),
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId },
    }),
    `affiliation ${lastName}`,
  );
  createdAffiliations.push(affiliation.id);

  must(await addIdentifier(system, { personId: person.id, type: 'AADHAAR', value: '234567890123' }), 'aadhaar');

  return { person, affiliation };
}

async function makeUser(username: string, personId: string, roles: { code: string; scopeType: 'GLOBAL' | 'ORG_UNIT' | 'SELF'; scopeId?: string }[]) {
  const account = must(
    await createUserAccount(system, { personId, username: `${MARKER}-${username}`, password: PASSWORD }),
    `user ${username}`,
  );
  createdUsers.push(account.id);

  for (const role of roles) {
    must(
      await assignRole(system, {
        userAccountId: account.id,
        roleCode: role.code,
        scopeType: role.scopeType,
        scopeId: role.scopeId ?? null,
        validFrom: day('2024-01-01'),
      }),
      `assign ${role.code}`,
    );
  }

  return buildActor({ id: account.id, personId, username: account.username });
}

async function main(): Promise<void> {
  console.log('Phase 3 acceptance — Access control and authentication');
  await wakeDatabase();

  const entities = must(await getLegalEntities(system), 'legal entities');
  const entity = entities[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  // school ⊃ dept-a (the HOD's), and a sibling school the HOD must not see.
  const school = must(
    await createOrgUnit(system, {
      legalEntityId: entity.id,
      code: `${MARKER}-SCH`,
      name: 'Scoped School',
      type: 'SCHOOL',
      effectiveFrom: day('2020-01-01'),
    }),
    'school',
  );
  createdUnits.push(school.id);

  const inside = must(
    await createOrgUnit(system, {
      legalEntityId: entity.id,
      parentId: school.id,
      code: `${MARKER}-IN`,
      name: 'Inside Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2020-01-01'),
    }),
    'inside dept',
  );
  createdUnits.push(inside.id);

  const outside = must(
    await createOrgUnit(system, {
      legalEntityId: entity.id,
      code: `${MARKER}-OUT`,
      name: 'Outside Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2020-01-01'),
    }),
    'outside dept',
  );
  createdUnits.push(outside.id);

  const hodStaff = await makeStaff('Hod', school.id);
  const insideStaff = await makeStaff('Inside', inside.id);
  const outsideStaff = await makeStaff('Outside', outside.id);
  const hrStaff = await makeStaff('HrManager', school.id);
  const hrExecStaff = await makeStaff('HrExecutive', school.id);

  // ---------------------------------------------------------------------
  console.log('\n  Authentication');

  const hod = await makeUser('hod', hodStaff.person.id, [
    { code: 'HOD', scopeType: 'ORG_UNIT', scopeId: school.id },
  ]);
  const employee = await makeUser('employee', outsideStaff.person.id, [
    { code: 'EMPLOYEE', scopeType: 'SELF' },
  ]);
  const hrManager = await makeUser('hrmanager', hrStaff.person.id, [
    { code: 'HR_MANAGER', scopeType: 'GLOBAL' },
  ]);
  const hrExecutive = await makeUser('hrexec', hrExecStaff.person.id, [
    { code: 'HR_EXECUTIVE', scopeType: 'GLOBAL' },
  ]);

  const goodLogin = await authenticate(`${MARKER}-hod`, PASSWORD);
  check('a correct password authenticates', !isErr(goodLogin));

  const badLogin = await authenticate(`${MARKER}-hod`, 'wrong-password');
  check('a wrong password is refused', isErr(badLogin));

  const noSuchUser = await authenticate(`${MARKER}-nobody`, PASSWORD);
  check('an unknown username is refused', isErr(noSuchUser));
  if (isErr(badLogin) && isErr(noSuchUser)) {
    check(
      'both failures give the same message, so usernames cannot be enumerated',
      badLogin.error.message === noSuchUser.error.message,
    );
  }

  // Two rows, not three: an unknown username has no account to attach a row to.
  // Recording one against a placeholder would let an attacker confirm which
  // usernames exist by watching the audit log grow.
  const loginAudit = await db.auditLog.count({
    where: { entityType: 'user_account', action: 'LOGIN' },
  });
  check('the successful and failed attempts against a real account are audited', loginAudit >= 2, `${loginAudit} rows`);

  // ---------------------------------------------------------------------
  console.log('\n  1. A HOD-scoped user sees only their unit and descendants');

  const hodScope = scopeFor(hod, PERMISSIONS.PERSON_READ);
  check('the HOD resolves to an org-unit scope', hodScope.kind === 'orgUnits');
  if (hodScope.kind === 'orgUnits') {
    check('the scope includes the sub-department', hodScope.unitIds.includes(inside.id));
    check('the scope excludes the sibling department', !hodScope.unitIds.includes(outside.id));
  }

  const hodList = must(await searchPersons(hod, { pageSize: 200 }), 'hod list');
  const visibleIds = hodList.data.map((row) => row.id);

  check('the HOD sees staff in their own unit', visibleIds.includes(hodStaff.person.id));
  check('the HOD sees staff in a sub-unit', visibleIds.includes(insideStaff.person.id));
  check('the HOD does not see staff in another unit', !visibleIds.includes(outsideStaff.person.id));
  check(
    'the total reflects the scope, so the count does not leak either',
    hodList.meta.total === visibleIds.length,
    `${hodList.meta.total} vs ${visibleIds.length}`,
  );

  // ---------------------------------------------------------------------
  console.log('\n  2. Reaching another unit’s record by direct URL is refused');

  const direct = await getPerson(hod, outsideStaff.person.id);
  check('fetching an out-of-scope person by id is refused', isErr(direct));
  if (isErr(direct)) {
    check('the refusal is OUT_OF_SCOPE, not NOT_FOUND', direct.error.code === 'OUT_OF_SCOPE', direct.error.code);
  }

  const inScopeDirect = await getPerson(hod, insideStaff.person.id);
  check('fetching an in-scope person by id succeeds', !isErr(inScopeDirect));

  // ---------------------------------------------------------------------
  console.log('\n  3. An employee sees only their own record');

  const employeeList = must(await searchPersons(employee, { pageSize: 200 }), 'employee list');
  check('an employee’s list contains exactly one person', employeeList.data.length === 1);
  check('and it is themselves', employeeList.data[0]?.id === outsideStaff.person.id);

  const colleague = await getPerson(employee, insideStaff.person.id);
  check('an employee cannot open a colleague’s record', isErr(colleague));

  const own = await getPerson(employee, outsideStaff.person.id);
  check('an employee can open their own record', !isErr(own));

  // ---------------------------------------------------------------------
  console.log('\n  4. Aadhaar is masked for HR_EXECUTIVE and unmasked for HR_MANAGER');

  const masked = must(await getIdentifiers(hrExecutive, insideStaff.person.id), 'hr exec identifiers');
  const unmasked = must(await getIdentifiers(hrManager, insideStaff.person.id), 'hr manager identifiers');

  check('HR_EXECUTIVE sees the Aadhaar masked', masked[0]?.isMasked === true);
  check('the masked value does not contain the number', masked[0]?.value.includes('234567890123') !== true);
  check('the masked value keeps the last four digits recognisable', masked[0]?.value.endsWith('0123') === true);

  check('HR_MANAGER sees the Aadhaar in full', unmasked[0]?.isMasked === false);
  check('and the value is the real one', unmasked[0]?.value === '234567890123');

  check(
    'the difference is the permission, not the role name',
    hrManager.permissions.has(PERMISSIONS.PERSON_IDENTIFIER_UNMASK) &&
      !hrExecutive.permissions.has(PERMISSIONS.PERSON_IDENTIFIER_UNMASK),
  );

  // ---------------------------------------------------------------------
  console.log('\n  5. Each unmask produces an audit row');

  const unmaskRows = await db.auditLog.count({
    where: {
      action: 'VIEW_SENSITIVE',
      entityId: insideStaff.person.id,
      actorUserId: hrManager.userAccountId,
    },
  });
  check('unmasking wrote a VIEW_SENSITIVE audit row', unmaskRows >= 1, `${unmaskRows} rows`);

  const maskedRows = await db.auditLog.count({
    where: {
      action: 'VIEW_SENSITIVE',
      entityId: insideStaff.person.id,
      actorUserId: hrExecutive.userAccountId,
    },
  });
  check('viewing masked values writes no unmask row', maskedRows === 0, `${maskedRows} rows`);

  // ---------------------------------------------------------------------
  console.log('\n  Supporting: revocation and expiry take effect immediately');

  const assignments = await db.userRoleAssignment.findMany({
    where: { userAccountId: hod.userAccountId ?? '' },
    select: { id: true },
  });
  await db.userRoleAssignment.updateMany({
    where: { id: { in: assignments.map((row) => row.id) } },
    data: { deletedAt: new Date() },
  });

  const afterRevoke: Actor = await buildActor({
    id: hod.userAccountId ?? '',
    personId: hodStaff.person.id,
    username: 'revoked',
  });
  check('a revoked role leaves no permissions', afterRevoke.permissions.size === 0);
  check('and the list query returns nothing', (await searchPersons(afterRevoke, {})).ok === false);
}

async function cleanup(): Promise<void> {
  const assignments = await db.affiliationAssignment.findMany({
    where: { affiliationId: { in: createdAffiliations } },
    select: { id: true },
  });
  const statuses = await db.employmentStatusHistory.findMany({
    where: { affiliationId: { in: createdAffiliations } },
    select: { id: true },
  });
  const identifiers = await db.personIdentifier.findMany({
    where: { personId: { in: createdPeople } },
    select: { id: true },
  });
  const histories = await db.orgUnitHistory.findMany({
    where: { orgUnitId: { in: createdUnits } },
    select: { id: true },
  });
  const roleAssignments = await db.userRoleAssignment.findMany({
    where: { userAccountId: { in: createdUsers } },
    select: { id: true },
  });

  const auditIds = [
    ...createdPeople,
    ...createdUnits,
    ...createdAffiliations,
    ...createdUsers,
    ...assignments.map((r) => r.id),
    ...statuses.map((r) => r.id),
    ...identifiers.map((r) => r.id),
    ...histories.map((r) => r.id),
    ...roleAssignments.map((r) => r.id),
  ];

  await db.userRoleAssignment.deleteMany({ where: { userAccountId: { in: createdUsers } } });
  await db.userAccount.deleteMany({ where: { id: { in: createdUsers } } });
  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.affiliation.deleteMany({ where: { id: { in: createdAffiliations } } });
  await db.personIdentifier.deleteMany({ where: { personId: { in: createdPeople } } });
  await db.person.deleteMany({ where: { id: { in: createdPeople } } });
  await db.orgUnitHistory.deleteMany({ where: { orgUnitId: { in: createdUnits } } });
  for (let pass = 0; pass < 5; pass += 1) {
    await db.orgUnit.deleteMany({ where: { id: { in: createdUnits }, children: { none: {} } } });
  }
  await db.auditLog.deleteMany({ where: { entityId: { in: auditIds } } });

  console.log('\n  Cleaned up.');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    failed += 1;
  })
  .then(cleanup)
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
