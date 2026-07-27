/**
 * Proves the Phase 4 acceptance criteria against the real database.
 *
 *   - countWorkingDays excludes Sundays and 2nd/4th Saturdays correctly across
 *     a month boundary
 *   - A department-level override resolves ahead of the campus calendar
 *   - A leave period spanning a holiday returns the correct holiday list
 *
 * Uses the application's Prisma singleton rather than its own client. Two
 * clients means two connection pools against the same Neon endpoint, and
 * under load they starve each other rather than sharing.
 */
import { wakeDatabase } from './wake-db.mts';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { systemActor } from '../src/lib/session';
import { createAffiliation } from '../src/modules/platform/affiliation/api';
import {
  addDeclaredVacation,
  addHolidays,
  countCalendarDays,
  countWorkingDays,
  createCalendar,
  describeWorkingDays,
  getHolidaysBetween,
  isInDeclaredVacation,
  isWorkingDay,
  resolveCalendar,
} from '../src/modules/platform/calendar/api';
import { createPerson } from '../src/modules/platform/identity/api';
import { createOrgUnit, getLegalEntities } from '../src/modules/platform/organisation/api';

const actor = systemActor({ displayName: 'Phase 4 verification' });

const MARKER = 'P4V';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const createdUnits: string[] = [];
const createdPeople: string[] = [];
const createdAffiliations: string[] = [];
const createdCalendars: string[] = [];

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
  console.log('Phase 4 acceptance — Calendar');
  await wakeDatabase();

  const entity = must(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  // campus ⊃ department. The seeded entity default covers the whole university.
  const campus = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      code: `${MARKER}-CAMPUS`,
      name: 'Verification Campus',
      type: 'CAMPUS',
      effectiveFrom: day('2020-01-01'),
    }),
    'campus',
  );
  createdUnits.push(campus.id);

  const department = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      parentId: campus.id,
      code: `${MARKER}-DEPT`,
      name: 'Verification Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2020-01-01'),
    }),
    'department',
  );
  createdUnits.push(department.id);

  const person = must(await createPerson(actor, { firstName: MARKER, lastName: 'Staff' }), 'person');
  createdPeople.push(person.id);

  const affiliation = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2024-01-01'),
      legalEntityId: entity.id,
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: department.id },
    }),
    'affiliation',
  );
  createdAffiliations.push(affiliation.id);

  // ---------------------------------------------------------------------
  console.log('\n  1. countWorkingDays excludes Sundays and 2nd/4th Saturdays across a month boundary');

  // 2026-01-19 (Mon) to 2026-02-08 (Sun). Sundays 25 Jan, 1 and 8 Feb.
  // 4th Saturday 24 Jan is off; 31 Jan (5th) and 7 Feb (1st) are working.
  const acrossBoundary = must(
    await countWorkingDays(actor, affiliation.id, day('2026-01-19'), day('2026-02-08')),
    'across boundary',
  );
  // 17 by the working pattern alone, less Republic Day on 26 January.
  check('21 calendar days become 16 working days', acrossBoundary === 16, `got ${acrossBoundary}`);
  check('the calendar-day count excludes nothing', countCalendarDays(day('2026-01-19'), day('2026-02-08')) === 21);

  const january = must(
    await describeWorkingDays(actor, affiliation.id, day('2026-01-01'), day('2026-01-31')),
    'january',
  );
  check('January 2026 has 31 calendar days', january.calendarDays === 31);
  check('four Sundays plus the 2nd and 4th Saturday are off', january.weeklyOffs === 6, `${january.weeklyOffs}`);
  check(
    'Republic Day is excluded on top of those',
    january.holidays.some((holiday) => holiday.name === 'Republic Day'),
  );
  check('leaving 24 working days in January', january.workingDays === 24, `${january.workingDays}`);

  check(
    'a working Monday is a working day',
    must(await isWorkingDay(actor, affiliation.id, day('2026-01-05')), 'monday'),
  );
  check(
    'a Sunday is not',
    !must(await isWorkingDay(actor, affiliation.id, day('2026-01-04')), 'sunday'),
  );
  check(
    'the 2nd Saturday is not',
    !must(await isWorkingDay(actor, affiliation.id, day('2026-01-10')), '2nd saturday'),
  );
  check(
    'the 3rd Saturday is',
    must(await isWorkingDay(actor, affiliation.id, day('2026-01-17')), '3rd saturday'),
  );

  const acrossYear = must(
    await countWorkingDays(actor, affiliation.id, day('2026-12-28'), day('2027-01-05')),
    'across year',
  );
  check(
    'a range spanning new year resolves against both years’ calendars',
    acrossYear > 0 && acrossYear < 9,
    `${acrossYear}`,
  );

  // ---------------------------------------------------------------------
  console.log('\n  2. A department-level override resolves ahead of the campus calendar');

  const beforeOverride = must(await resolveCalendar(actor, affiliation.id, day('2026-03-02')), 'before override');
  check('with no unit calendar, the entity default governs', beforeOverride.isDefault);
  check('and it says so', beforeOverride.resolvedBy.includes('default'), beforeOverride.resolvedBy);

  const campusCalendar = must(
    await createCalendar(actor, {
      name: `${MARKER} Campus 2026`,
      year: 2026,
      legalEntityId: entity.id,
      orgUnitId: campus.id,
    }),
    'campus calendar',
  );
  createdCalendars.push(campusCalendar.id);

  const withCampus = must(await resolveCalendar(actor, affiliation.id, day('2026-03-02')), 'with campus');
  check('a campus calendar is inherited by the department beneath it', withCampus.id === campusCalendar.id);
  check('and it is reported as inherited', withCampus.resolvedBy.includes('parent'), withCampus.resolvedBy);

  const departmentCalendar = must(
    await createCalendar(actor, {
      name: `${MARKER} Department 2026`,
      year: 2026,
      legalEntityId: entity.id,
      orgUnitId: department.id,
      // A five-day week, so the override is visible in the day count too.
      workingPattern: [
        { dayOfWeek: 0, isWorking: false, isHalfDay: false, weekOfMonth: null },
        { dayOfWeek: 1, isWorking: true, isHalfDay: false, weekOfMonth: null },
        { dayOfWeek: 2, isWorking: true, isHalfDay: false, weekOfMonth: null },
        { dayOfWeek: 3, isWorking: true, isHalfDay: false, weekOfMonth: null },
        { dayOfWeek: 4, isWorking: true, isHalfDay: false, weekOfMonth: null },
        { dayOfWeek: 5, isWorking: true, isHalfDay: false, weekOfMonth: null },
        { dayOfWeek: 6, isWorking: false, isHalfDay: false, weekOfMonth: null },
      ],
    }),
    'department calendar',
  );
  createdCalendars.push(departmentCalendar.id);

  const withDepartment = must(await resolveCalendar(actor, affiliation.id, day('2026-03-02')), 'with department');
  check(
    'the department override resolves ahead of the campus calendar',
    withDepartment.id === departmentCalendar.id,
  );
  check('and it is reported as the unit’s own', withDepartment.resolvedBy.includes('own'), withDepartment.resolvedBy);

  // March 2026: 31 days, 5 Sundays (1, 8, 15, 22, 29), 4 Saturdays (7, 14, 21, 28).
  const marchFiveDay = must(
    await countWorkingDays(actor, affiliation.id, day('2026-03-01'), day('2026-03-31')),
    'march five-day',
  );
  // March 2026 on a five-day week: 31 days less 5 Sundays and 4 Saturdays = 22,
  // less Holi on the 4th, which the department calendar inherits from the entity
  // default. A unit that changes its working week has not stopped observing Holi.
  check(
    'the override changes the working-day count, not just the label',
    marchFiveDay === 21,
    `${marchFiveDay} — expected 21 on a five-day week with Holi`,
  );
  const marchDetail = must(
    await describeWorkingDays(actor, affiliation.id, day('2026-03-01'), day('2026-03-31')),
    'march detail',
  );
  check(
    'the unit override still inherits the entity’s holidays',
    marchDetail.holidays.some((entry) => entry.name === 'Holi'),
    marchDetail.holidays.map((entry) => entry.name).join(', ') || 'none',
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. A leave period spanning a holiday returns the correct holiday list');

  const spanning = must(
    await getHolidaysBetween(actor, affiliation.id, day('2026-01-24'), day('2026-01-28')),
    'holidays between',
  );
  check('one holiday is reported', spanning.length === 1, `${spanning.length}`);
  check('and it is named', spanning[0]?.name === 'Republic Day', spanning[0]?.name ?? 'none');
  check('and dated correctly', spanning[0]?.date.toISOString().slice(0, 10) === '2026-01-26');

  const noHolidays = must(
    await getHolidaysBetween(actor, affiliation.id, day('2026-01-05'), day('2026-01-09')),
    'no holidays',
  );
  check('a period with no holiday reports none', noHolidays.length === 0);

  // A holiday falling on a weekly off is a weekly off, not a second exclusion.
  must(
    await addHolidays(actor, {
      calendarId: departmentCalendar.id,
      holidays: [{ date: day('2026-03-08'), name: `${MARKER} Sunday Festival` }],
    }),
    'sunday holiday',
  );
  const onSunday = must(
    await getHolidaysBetween(actor, affiliation.id, day('2026-03-07'), day('2026-03-09')),
    'sunday holiday list',
  );
  check('a holiday falling on a weekly off is not double-counted', onSunday.length === 0, `${onSunday.length}`);

  const breakdown = must(
    await describeWorkingDays(actor, affiliation.id, day('2026-01-24'), day('2026-01-28')),
    'breakdown',
  );
  check(
    'the per-day breakdown explains each exclusion',
    breakdown.days.map((entry) => entry.kind).join(',') === 'WEEKLY_OFF,WEEKLY_OFF,HOLIDAY,FULL,FULL',
    breakdown.days.map((entry) => entry.kind).join(','),
  );

  // ---------------------------------------------------------------------
  console.log('\n  Supporting: declared vacation windows');

  must(
    await addDeclaredVacation(actor, {
      calendarId: departmentCalendar.id,
      name: `${MARKER} Summer`,
      startDate: day('2026-05-11'),
      endDate: day('2026-05-24'),
      appliesToCadre: ['TEACHING'],
    }),
    'vacation',
  );

  check(
    'a teaching affiliation is inside the window',
    must(await isInDeclaredVacation(actor, affiliation.id, day('2026-05-15')), 'inside'),
  );
  check(
    'and outside it after the end date',
    !must(await isInDeclaredVacation(actor, affiliation.id, day('2026-05-25')), 'outside'),
  );

  const nonTeachingPerson = must(
    await createPerson(actor, { firstName: MARKER, lastName: 'NonTeaching' }),
    'non-teaching person',
  );
  createdPeople.push(nonTeachingPerson.id);
  const nonTeaching = must(
    await createAffiliation(actor, {
      personId: nonTeachingPerson.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'NON_TEACHING',
      startDate: day('2024-01-01'),
      legalEntityId: entity.id,
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: department.id },
    }),
    'non-teaching affiliation',
  );
  createdAffiliations.push(nonTeaching.id);

  check(
    'non-teaching staff are outside a teaching-only vacation window',
    !must(await isInDeclaredVacation(actor, nonTeaching.id, day('2026-05-15')), 'non-teaching'),
  );

  // ---------------------------------------------------------------------
  console.log('\n  Supporting: refusals rather than wrong answers');

  const inverted = await countWorkingDays(actor, affiliation.id, day('2026-02-01'), day('2026-01-01'));
  check('an inverted range is refused, not silently zero', isErr(inverted));

  const unconfiguredYear = await countWorkingDays(actor, affiliation.id, day('2035-01-01'), day('2035-01-31'));
  check('a year with no calendar is refused rather than guessed', isErr(unconfiguredYear));
  if (isErr(unconfiguredYear)) {
    check(
      'and the refusal says what to do',
      unconfiguredYear.error.code === 'CONFIGURATION_MISSING',
      unconfiguredYear.error.code,
    );
  }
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
  const histories = await db.orgUnitHistory.findMany({
    where: { orgUnitId: { in: createdUnits } },
    select: { id: true },
  });

  const auditIds = [
    ...createdPeople,
    ...createdUnits,
    ...createdAffiliations,
    ...createdCalendars,
    ...assignments.map((r) => r.id),
    ...statuses.map((r) => r.id),
    ...histories.map((r) => r.id),
  ];

  await db.declaredVacation.deleteMany({ where: { calendarId: { in: createdCalendars } } });
  await db.holiday.deleteMany({ where: { calendarId: { in: createdCalendars } } });
  await db.calendarWorkingPattern.deleteMany({ where: { calendarId: { in: createdCalendars } } });
  await db.calendar.deleteMany({ where: { id: { in: createdCalendars } } });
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
