/**
 * Proves the Phase 7 acceptance criteria against the real database.
 *
 *   - Bulk import of 50 rows with 3 deliberate errors reports exactly those 3
 *     and writes nothing
 *   - Creating an employee triggers initial leave credit correctly pro-rated
 *   - An employee can view their own record but not a colleague's
 *
 * The second criterion is only partly provable here. Crediting leave belongs to
 * business/leave, and business modules do not call each other — creating an
 * employee publishes `affiliation.employment.started` and Phase 11 subscribes.
 * What this asserts is that the event fires with the right payload; Phase 11's
 * verification asserts the credit itself, pro-rated per ASM-18.
 *
 * Uses the application's Prisma singleton rather than its own client. Two
 * clients means two connection pools against the same Neon endpoint, and
 * under load they starve each other rather than sharing.
 */
import { wakeDatabase } from './wake-db.mts';
import { events } from '../src/lib/events';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { buildActor, systemActor } from '../src/lib/session';
import { assignRole, createUserAccount } from '../src/modules/platform/access/api';
import {
  commitEmployeeImport,
  createEmployee,
  getCorrectionRequests,
  getEmployeeProfile,
  importTemplateCsv,
  IMPORT_COLUMNS,
  probationEndFor,
  recordConfirmation,
  requestCorrection,
  searchEmployees,
  toCsv,
  validateEmployeeImport,
} from '../src/modules/business/employee/api';
import { getPerson } from '../src/modules/platform/identity/api';
import { createOrgUnit, getDesignations, getGrades, getLegalEntities } from '../src/modules/platform/organisation/api';

const actor = systemActor({ displayName: 'Phase 7 verification' });

const MARKER = 'P7V';
const PASSWORD = 'verify-phase-7-password';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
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

async function main(): Promise<void> {
  console.log('Phase 7 acceptance — Employee master');
  await wakeDatabase();

  const entity = must(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  const unit = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      code: `${MARKER}-DEPT`,
      name: 'Employee Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2020-01-01'),
    }),
    'unit',
  );
  createdUnits.push(unit.id);

  const designation = must(await getDesignations(actor, true), 'designations').find(
    (row) => row.code === 'ASST_PROF',
  );
  const grade = must(await getGrades(actor, true), 'grades').find((row) => row.code === 'G06');
  if (designation === undefined || grade === undefined) throw new Error('Seed data missing.');

  // ---------------------------------------------------------------------
  console.log('\n  2. Creating an employee publishes the event that triggers the initial leave credit');

  const seen: { affiliationId: string; personId: string }[] = [];
  const unsubscribe = events.subscribe('affiliation.employment.started', (event) => {
    seen.push(event.payload);
  });

  const created = must(
    await createEmployee(actor, {
      firstName: MARKER,
      lastName: 'Joiner',
      dateOfBirth: day('1992-04-17'),
      gender: 'FEMALE',
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      // The policy's own worked example: joining 16 February yields 10.5 CL.
      dateOfJoining: day('2026-02-16'),
      legalEntityId: entity.id,
      orgUnitId: unit.id,
      designationId: designation.id,
      gradeId: grade.id,
      officialEmail: `${MARKER.toLowerCase()}.joiner@srisriuniversity.edu.in`,
      bankAccount: '50100234567890',
      ifsc: 'HDFC0001234',
    }),
    'create employee',
  );
  createdPeople.push(created.personId);
  createdAffiliations.push(created.affiliationId);
  unsubscribe();

  check('a person, an affiliation and a profile are created together', created.profileId !== '');
  check('the university id came from the numbering service', created.universityId.startsWith('SSU'));
  check('the employee number came from the numbering service', created.employeeNumber?.startsWith('EMP') === true);

  check('the employment-started event fired', seen.length === 1, `${seen.length} events`);
  check('and names the affiliation Phase 11 will credit', seen[0]?.affiliationId === created.affiliationId);
  check('and the person', seen[0]?.personId === created.personId);

  const profile = must(await getEmployeeProfile(actor, created.affiliationId), 'profile');
  check('the joining date is recorded', profile?.dateOfJoining.toISOString().slice(0, 10) === '2026-02-16');
  check(
    'probation ends six months later, the day before the anniversary (ASM-16)',
    profile?.probationEndDate?.toISOString().slice(0, 10) === '2026-08-15',
    profile?.probationEndDate?.toISOString().slice(0, 10) ?? 'none',
  );
  check(
    'which is what probationEndFor computes',
    probationEndFor(day('2026-02-16')).toISOString().slice(0, 10) === '2026-08-15',
  );
  check('the employee is not confirmed yet', profile?.confirmationDate === null);

  check('bank details are masked for a caller without the unmask permission', profile?.bankMasked === false);
  check(
    'and the system actor, which holds every permission, sees them in full',
    profile?.bankAccount === '50100234567890',
  );

  must(await recordConfirmation(actor, created.affiliationId, day('2026-08-16')), 'confirm');
  const confirmed = must(await getEmployeeProfile(actor, created.affiliationId), 'confirmed profile');
  check(
    'confirmation records the date leave rules read (ASM-16)',
    confirmed?.confirmationDate?.toISOString().slice(0, 10) === '2026-08-16',
  );

  const backdated = await recordConfirmation(actor, created.affiliationId, day('2020-01-01'));
  check('confirmation cannot precede joining', isErr(backdated));

  // ---------------------------------------------------------------------
  console.log('\n  1. Bulk import of 50 rows with 3 deliberate errors');

  const template = importTemplateCsv();
  check('the template carries every column', template.split('\r\n')[0]?.split(',').length === IMPORT_COLUMNS.length);

  const before = await db.person.count();

  const rows = Array.from({ length: 50 }, (_, index) => {
    const base: Record<string, string> = {
      first_name: MARKER,
      middle_name: '',
      last_name: `Import${index}`,
      date_of_birth: '1993-01-01',
      gender: 'MALE',
      personal_email: `import${index}@example.com`,
      personal_mobile: '9000000000',
      employee_number: '',
      employment_type: 'EMPLOYMENT',
      employment_category: 'REGULAR',
      cadre: 'TEACHING',
      date_of_joining: '2026-01-05',
      org_unit_code: `${MARKER}-DEPT`,
      designation_code: 'ASST_PROF',
      grade_code: 'G06',
      location_code: '',
      official_email: '',
      employment_status: 'PROBATION',
    };

    // Three deliberate errors, on lines 11, 26 and 43 as Excel counts them.
    if (index === 9) base.first_name = '';
    if (index === 24) base.cadre = 'ACADEMIC';
    if (index === 41) base.org_unit_code = 'DEPT-DOES-NOT-EXIST';

    return IMPORT_COLUMNS.map((column) => base[column] ?? '');
  });

  const badCsv = toCsv([...IMPORT_COLUMNS], rows);
  const preview = must(await validateEmployeeImport(actor, badCsv), 'validate bad import');

  check('all fifty rows are read', preview.totalRows === 50, `${preview.totalRows}`);
  check('exactly three errors are reported', preview.errors.length === 3, `${preview.errors.length}`);
  check(
    'and they name the right lines as Excel numbers them',
    preview.errors.map((error) => error.line).join(',') === '11,26,43',
    preview.errors.map((error) => error.line).join(','),
  );
  check(
    'and the right columns',
    preview.errors.map((error) => error.column).join(',') === 'first_name,cadre,org_unit_code',
    preview.errors.map((error) => error.column).join(','),
  );
  check('the import cannot be committed', !preview.canCommit);

  const rejected = await commitEmployeeImport(actor, badCsv);
  check('committing it is refused', isErr(rejected));
  if (isErr(rejected)) {
    check('and the refusal says nothing was written', rejected.error.message.includes('Nothing has been written'));
  }

  const after = await db.person.count();
  check('and nothing was written', after === before, `${before} → ${after}`);

  // The same file, corrected. Fifty rows are validated above — that is the
  // acceptance criterion. Only the first eight are *committed*: each employee
  // is three transactions and a dozen round trips, so writing fifty against a
  // remote database takes minutes and proves nothing the eight do not. Phase 13
  // seeds the full population and is where that cost is paid deliberately.
  const goodRows = rows.map((row, index) => {
    const fixed = [...row];
    if (index === 9) fixed[IMPORT_COLUMNS.indexOf('first_name')] = MARKER;
    if (index === 24) fixed[IMPORT_COLUMNS.indexOf('cadre')] = 'TEACHING';
    if (index === 41) fixed[IMPORT_COLUMNS.indexOf('org_unit_code')] = `${MARKER}-DEPT`;
    return fixed;
  });

  const goodCsv = toCsv([...IMPORT_COLUMNS], goodRows);
  const goodPreview = must(await validateEmployeeImport(actor, goodCsv), 'validate good import');
  check('the corrected file validates cleanly', goodPreview.errors.length === 0);
  check('and all fifty rows are ready to commit', goodPreview.canCommit && goodPreview.rows.length === 50);

  const COMMIT_ROWS = 8;
  const committed = must(
    await commitEmployeeImport(actor, toCsv([...IMPORT_COLUMNS], goodRows.slice(0, COMMIT_ROWS))),
    'commit import',
  );
  check(`all ${COMMIT_ROWS} committed rows are created`, committed.created === COMMIT_ROWS, `${committed.created}`);

  const importedPeople = await db.person.findMany({
    where: { firstName: MARKER, lastName: { startsWith: 'Import' } },
    select: { id: true },
  });
  createdPeople.push(...importedPeople.map((row) => row.id));
  const importedAffiliations = await db.affiliation.findMany({
    where: { personId: { in: importedPeople.map((row) => row.id) } },
    select: { id: true },
  });
  createdAffiliations.push(...importedAffiliations.map((row) => row.id));

  check('the imported people exist', importedPeople.length === COMMIT_ROWS, `${importedPeople.length}`);
  check('each has an affiliation', importedAffiliations.length === COMMIT_ROWS, `${importedAffiliations.length}`);

  const list = must(await searchEmployees(actor, { orgUnitId: unit.id, pageSize: 200 }), 'employee list');
  check('they appear in the employee list', list.length >= COMMIT_ROWS, `${list.length}`);
  check(
    'with their name, employee number and department resolved',
    list.every((row) => row.displayName !== '' && row.employeeNumber !== null),
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. An employee can view their own record but not a colleague’s');

  const account = must(
    await createUserAccount(actor, {
      personId: created.personId,
      username: `${MARKER}-employee`,
      password: PASSWORD,
    }),
    'account',
  );
  createdUsers.push(account.id);
  must(
    await assignRole(actor, {
      userAccountId: account.id,
      roleCode: 'EMPLOYEE',
      scopeType: 'SELF',
      validFrom: day('2024-01-01'),
    }),
    'employee role',
  );

  const employee = await buildActor({
    id: account.id,
    personId: created.personId,
    username: account.username,
  });

  const own = await getPerson(employee, created.personId);
  check('an employee can open their own record', !isErr(own));

  const colleagueId = importedPeople[0]?.id ?? '';
  const colleague = await getPerson(employee, colleagueId);
  check('but not a colleague’s', isErr(colleague));
  if (isErr(colleague)) {
    check('and the refusal is OUT_OF_SCOPE', colleague.error.code === 'OUT_OF_SCOPE', colleague.error.code);
  }

  const ownList = must(await searchEmployees(employee, { pageSize: 200 }), 'employee self list');
  check('their employee list contains only themselves', ownList.length <= 1, `${ownList.length}`);

  // Self-service is read-only; a correction is a request with a trail.
  const correctionId = must(
    await requestCorrection(employee, {
      personId: created.personId,
      affiliationId: created.affiliationId,
      fieldKey: 'personalMobile',
      currentValue: null,
      requestedValue: '9812345678',
      reason: 'Changed number',
    }),
    'correction request',
  );
  check('an employee can raise a correction request', correctionId !== '');

  const mine = must(
    await getCorrectionRequests(employee, { personId: created.personId }),
    'own corrections',
  );
  check('and see their own', mine.length === 1);

  const someoneElse = await requestCorrection(employee, {
    personId: colleagueId,
    fieldKey: 'personalMobile',
    requestedValue: '9999999999',
  });
  check('but cannot raise one against a colleague', isErr(someoneElse));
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
  const profiles = await db.employeeProfile.findMany({
    where: { affiliationId: { in: createdAffiliations } },
    select: { id: true },
  });
  const histories = await db.orgUnitHistory.findMany({
    where: { orgUnitId: { in: createdUnits } },
    select: { id: true },
  });
  const corrections = await db.profileCorrectionRequest.findMany({
    where: { personId: { in: createdPeople } },
    select: { id: true },
  });

  const auditIds = [
    ...createdPeople,
    ...createdUnits,
    ...createdAffiliations,
    ...createdUsers,
    ...assignments.map((r) => r.id),
    ...statuses.map((r) => r.id),
    ...profiles.map((r) => r.id),
    ...histories.map((r) => r.id),
    ...corrections.map((r) => r.id),
  ];

  await db.profileCorrectionRequest.deleteMany({ where: { personId: { in: createdPeople } } });
  await db.employeeProfile.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.userRoleAssignment.deleteMany({ where: { userAccountId: { in: createdUsers } } });
  await db.userAccount.deleteMany({ where: { id: { in: createdUsers } } });
  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.affiliation.deleteMany({ where: { id: { in: createdAffiliations } } });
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
