/**
 * The demo population — roughly 180 people.
 *
 * Enough to look like a university, small enough to seed quickly. Every one of
 * them goes through `createEmployee`, so the person, the affiliation, the
 * joining assignment and the employment status all arrive by the same path a
 * real hire would take, with audit entries and domain events firing as they
 * will in use (demo data spec §7).
 *
 * The joining-date distribution is the part that does real work. Twenty per
 * cent joined over ten years ago so encashment eligibility has somebody to be
 * true of; twenty per cent joined within the year so pro-rating has somebody to
 * pro-rate; and a deliberate handful land on the 15th and the 16th of a month,
 * because ASM-18 gives those two days different answers and a demo that cannot
 * show the difference cannot show the rule.
 */
import { isErr } from '../../../src/lib/result';
import { createEmployee, type CreatedEmployee } from '../../../src/modules/business/employee/api';
import type { Actor } from '../../../src/modules/platform/access/api';
import type { Cadre, EmploymentCategory } from '../../../src/modules/platform/affiliation/api';
import type { DesignationView } from '../../../src/modules/platform/organisation/api';

import { emailLocalPart, generateName, mobileNumber, type Gender } from './names';
import { addDays, addMonths, addYears, calendarDay, inBatches, withRetry, type Random } from './random';
import type { DemoStructure } from './structure';

/**
 * How many hires run at once.
 *
 * One. Not for want of trying: the work is latency-bound, so parallelism ought
 * to help, and a short burst of twelve at six-way concurrency does run twice as
 * fast. Sustained across a hundred and eighty it does not — Neon's free tier
 * answers "Response from the Engine was empty" partway through, and it did so
 * again at three-way with four retries apiece. Each hire is an interactive
 * transaction holding a connection for a dozen round trips, and the endpoint
 * will not carry several of those at once for minutes on end.
 *
 * So the population takes about seven minutes. That is the honest cost of
 * seeding through the service layer against this database, and a seed that
 * finishes slowly beats one that dies at person 47.
 */
export const CONCURRENCY = 1;

export const EMAIL_DOMAIN = 'srisriuniversity.edu.in';

export interface DemoPerson extends CreatedEmployee {
  readonly displayName: string;
  readonly gender: Gender;
  readonly cadre: Cadre;
  readonly employmentCategory: EmploymentCategory;
  readonly orgUnitCode: string;
  readonly designationCode: string;
  readonly dateOfJoining: Date;
  readonly officialEmail: string;
  readonly status: 'PROBATION' | 'CONFIRMED';
}

interface Plan {
  readonly name: ReturnType<typeof generateName>;
  readonly cadre: Cadre;
  readonly employmentCategory: EmploymentCategory;
  readonly type: 'EMPLOYMENT' | 'CONTRACT' | 'GUEST_ENGAGEMENT';
  readonly orgUnitCode: string;
  readonly orgUnitId: string;
  readonly designationCode: string;
  readonly designationId: string;
  readonly gradeId: string | null;
  readonly locationId: string;
  readonly dateOfJoining: Date;
  readonly status: 'PROBATION' | 'CONFIRMED';
  readonly officialEmail: string;
  readonly endDate: Date | null;
}

/**
 * A joining date drawn from the spec's distribution (§4).
 *
 * `index` rather than pure chance for the first ten, so the ASM-18 pair is
 * guaranteed rather than merely likely — a demo cannot depend on a coin landing
 * the right way up.
 */
function joiningDate(random: Random, today: Date, index: number): Date {
  if (index < 5) {
    // On or before the 15th: a full month's credit.
    const month = addMonths(today, -random.int(2, 9));
    return calendarDay(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), random.int(3, 15))));
  }
  if (index < 10) {
    // On or after the 16th: half a month's credit (ASM-18).
    const month = addMonths(today, -random.int(2, 9));
    return calendarDay(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), random.int(16, 27))));
  }

  const draw = random.next();
  if (draw < 0.2) return addDays(addYears(today, -random.int(10, 22)), -random.int(0, 300));
  if (draw < 0.5) return addDays(addYears(today, -random.int(3, 9)), -random.int(0, 300));
  if (draw < 0.8) return addDays(addYears(today, -random.int(1, 2)), -random.int(0, 300));
  return addDays(today, -random.int(30, 330));
}

/** Teaching ranks skew towards Assistant Professor, as a real faculty does. */
function teachingDesignation(random: Random): string {
  const draw = random.next();
  if (draw < 0.2) return 'PROFESSOR';
  if (draw < 0.5) return 'ASSOC_PROF';
  return 'ASST_PROF';
}

/**
 * Mostly the designations Leave Policy 3.3 leaves unmapped.
 *
 * That is the point of them: an unmapped designation routes by the ASM-13
 * fallback to the head of its org unit, and a demo where every request happens
 * to have an explicit mapping never shows the fallback working.
 */
function nonTeachingDesignation(random: Random): string {
  return random.pick([
    'DEP_REGISTRAR',
    'ASST_REGISTRAR',
    'ACCOUNTS_OFFICER',
    'SYS_ADMIN',
    'LAB_TECH',
    'HOSTEL_WARDEN',
    'SECURITY_SUP',
    'DEP_LIBRARIAN',
  ]);
}

export async function seedPeople(
  actor: Actor,
  structure: DemoStructure,
  designations: readonly DesignationView[],
  random: Random,
  today: Date,
  counts: { teaching: number; nonTeaching: number; contract: number; guest: number },
  usedNames: Set<string>,
  usedEmails: Set<string>,
): Promise<DemoPerson[]> {
  const byCode = new Map(designations.map((row) => [row.code, row]));
  const designationFor = (code: string): DesignationView => {
    const found = byCode.get(code);
    if (found === undefined) throw new Error(`Designation ${code} is not seeded.`);
    return found;
  };

  const teachingCodes = [...structure.teachingDepartments.keys()];
  const adminCodes = [...structure.adminDepartments.keys()];

  const plans: Plan[] = [];
  const total = counts.teaching + counts.nonTeaching + counts.contract + counts.guest;

  for (let index = 0; index < total; index += 1) {
    const gender: Gender = random.chance(0.42) ? 'FEMALE' : 'MALE';
    const name = generateName(random, gender, usedNames);
    const officialEmail = `${emailLocalPart(name, usedEmails)}@${EMAIL_DOMAIN}`;
    const joined = joiningDate(random, today, index);

    const teaching = index < counts.teaching;
    const nonTeaching = !teaching && index < counts.teaching + counts.nonTeaching;
    const contract = !teaching && !nonTeaching && index < counts.teaching + counts.nonTeaching + counts.contract;

    const unitCode = teaching || contract ? random.pick(teachingCodes) : random.pick(adminCodes);
    const unit = structure.teachingDepartments.get(unitCode) ?? structure.adminDepartments.get(unitCode);
    if (unit === undefined) throw new Error(`No org unit ${unitCode}.`);

    // Guest and contract faculty hold an ordinary academic designation; what
    // makes them guests is the employment *category*, which is what leave
    // eligibility reads. Conflating the two would put "Guest Faculty" in the
    // designation master, where a job title belongs.
    const designationCode = teaching
      ? teachingDesignation(random)
      : nonTeaching
        ? nonTeachingDesignation(random)
        : 'ASST_PROF';
    const designation = designationFor(designationCode);

    // Probation runs a year (ASM-16), so anybody who joined inside one is on it.
    const withinAYear = joined.getTime() > addYears(today, -1).getTime();

    plans.push({
      name,
      cadre: designation.cadre,
      employmentCategory: teaching || nonTeaching ? 'REGULAR' : contract ? random.pick(['CONTRACT', 'CONSULTANT'] as const) : 'GUEST_FACULTY',
      type: teaching || nonTeaching ? 'EMPLOYMENT' : contract ? 'CONTRACT' : 'GUEST_ENGAGEMENT',
      orgUnitCode: unitCode,
      orgUnitId: unit.id,
      designationCode,
      designationId: designation.id,
      gradeId: designation.gradeId,
      locationId: random.pick(structure.locationIds),
      dateOfJoining: joined,
      status: withinAYear ? 'PROBATION' : 'CONFIRMED',
      officialEmail,
      // Contract and guest engagements end; a couple of them soon, which is
      // what the contract-expiry alert needs to have anything to say.
      endDate: teaching || nonTeaching ? null : addDays(today, random.int(20, 400)),
    });
  }

  const created = await inBatches(plans, CONCURRENCY, async (plan) => {
    const result = await withRetry(() =>
      createEmployee(actor, {
        firstName: plan.name.firstName,
        middleName: plan.name.middleName,
        lastName: plan.name.lastName,
        dateOfBirth: addYears(plan.dateOfJoining, -random.int(24, 40)),
        gender: plan.name.gender,
        personalMobile: mobileNumber(random),
        type: plan.type,
        employmentCategory: plan.employmentCategory,
        cadre: plan.cadre,
        dateOfJoining: plan.dateOfJoining,
        endDate: plan.endDate,
        legalEntityId: structure.legalEntityId,
        orgUnitId: plan.orgUnitId,
        designationId: plan.designationId,
        gradeId: plan.gradeId,
        locationId: plan.locationId,
        initialStatus: plan.status,
        officialEmail: plan.officialEmail,
        officialMobile: mobileNumber(random),
      }),
    );
    if (isErr(result)) {
      throw new Error(
        `${plan.name.firstName} ${plan.name.lastName}: ${result.error.code} ${result.error.message}`,
      );
    }

    const person: DemoPerson = {
      ...result.data,
      displayName: `${plan.name.firstName} ${plan.name.lastName}`,
      gender: plan.name.gender,
      cadre: plan.cadre,
      employmentCategory: plan.employmentCategory,
      orgUnitCode: plan.orgUnitCode,
      designationCode: plan.designationCode,
      dateOfJoining: plan.dateOfJoining,
      officialEmail: plan.officialEmail,
      status: plan.status,
    };
    return person;
  });

  return created;
}
