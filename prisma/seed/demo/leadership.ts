/**
 * The office holders, and the twelve demo logins.
 *
 * Routing is the reason this file exists rather than being folded into the
 * population. A teaching request resolves through the applicant's designation
 * to a Dean (Leave Policy 3.3), and an unmapped non-teaching designation falls
 * back to the head of its org unit (ASM-13) — so a demo without a Dean per
 * faculty and a head per department has requests that resolve to nobody, and
 * the most persuasive thing the system does becomes invisible.
 *
 * Every unit therefore gets a head, and the campus gets one too, because ASM-13
 * climbs to the parent unit when the applicant *is* the head.
 */
import { isErr, type Result } from '../../../src/lib/result';
import { createEmployee } from '../../../src/modules/business/employee/api';
import { assignRole, createUserAccount, type Actor } from '../../../src/modules/platform/access/api';
import { getUserAccounts } from '../../../src/modules/platform/access/api';
import { setUnitHead, type DesignationView } from '../../../src/modules/platform/organisation/api';

import { emailLocalPart, generateName, mobileNumber } from './names';
import type { DemoPerson } from './people';
import { addYears, withRetry, type Random } from './random';
import type { DemoStructure } from './structure';

/**
 * One password for every demo login, shown on the sign-in screen in
 * development. This is a proof of concept holding invented people; a real
 * deployment authenticates against the university's OIDC and none of this runs.
 */
export const DEMO_PASSWORD = 'ssu-demo-2026';

export interface DemoLogin {
  readonly username: string;
  readonly roleCode: string;
  readonly demonstrates: string;
  readonly personName: string;
  readonly designation: string;
}

export interface Leadership {
  readonly people: readonly DemoPerson[];
  readonly logins: readonly DemoLogin[];
  /** Affiliation id of each faculty's Dean, keyed by faculty code. */
  readonly deans: ReadonlyMap<string, string>;
  /** Affiliation id of each administrative department's head, keyed by unit code. */
  readonly heads: ReadonlyMap<string, string>;
  readonly viceChancellorAffiliationId: string;
}

interface Post {
  readonly key: string;
  readonly designationCode: string;
  readonly unitCode: string;
  readonly headOf: string | null;
  readonly login: { username: string; roleCode: string; scope: 'GLOBAL' | 'ORG_UNIT'; demonstrates: string } | null;
}

function unwrap<T>(result: Result<T>, what: string): T {
  if (isErr(result)) throw new Error(`${what}: ${result.error.code} ${result.error.message}`);
  return result.data;
}

export async function seedLeadership(
  actor: Actor,
  structure: DemoStructure,
  designations: readonly DesignationView[],
  random: Random,
  today: Date,
  usedNames: Set<string>,
  usedEmails: Set<string>,
): Promise<Leadership> {
  const byCode = new Map(designations.map((row) => [row.code, row]));
  const designationFor = (code: string): DesignationView => {
    const found = byCode.get(code);
    if (found === undefined) throw new Error(`Designation ${code} is not seeded.`);
    return found;
  };

  const unitFor = (code: string): { id: string } => {
    if (code === 'CAMPUS') return { id: structure.campusId };
    const unit =
      structure.faculties.get(code) ??
      structure.adminDepartments.get(code) ??
      structure.teachingDepartments.get(code);
    if (unit === undefined) throw new Error(`No org unit ${code}.`);
    return { id: unit.id };
  };

  const posts: Post[] = [
    {
      key: 'vc',
      designationCode: 'VC',
      unitCode: 'CAMPUS',
      headOf: 'CAMPUS',
      login: {
        username: 'vc@demo.ssu',
        roleCode: 'VICE_CHANCELLOR',
        scope: 'GLOBAL',
        demonstrates: 'University-wide dashboards; approving Deans’ leave',
      },
    },
    {
      key: 'registrar',
      designationCode: 'EXEC_REGISTRAR',
      unitCode: 'ADM-REG',
      headOf: 'ADM-REG',
      login: {
        username: 'registrar@demo.ssu',
        roleCode: 'REGISTRAR',
        scope: 'GLOBAL',
        demonstrates: 'Org structure, committee membership, approvals',
      },
    },
    {
      key: 'dirops',
      designationCode: 'DIR_OPS',
      unitCode: 'ADM-EST',
      headOf: null,
      login: {
        username: 'dirops@demo.ssu',
        roleCode: 'DIRECTOR_OPERATIONS',
        scope: 'GLOBAL',
        demonstrates: 'Approving non-teaching HODs',
      },
    },
    {
      key: 'hrhead',
      designationCode: 'HOD_NT',
      unitCode: 'ADM-HR',
      headOf: 'ADM-HR',
      login: {
        username: 'hrhead@demo.ssu',
        roleCode: 'HR_MANAGER',
        scope: 'GLOBAL',
        demonstrates: 'Full HR access, configuration, year-end processing',
      },
    },
    {
      key: 'hrexec',
      designationCode: 'ASST_REGISTRAR',
      unitCode: 'ADM-HR',
      headOf: null,
      login: {
        username: 'hrexec@demo.ssu',
        roleCode: 'HR_EXECUTIVE',
        scope: 'GLOBAL',
        demonstrates: 'Day-to-day HR operations, masked sensitive fields',
      },
    },
    {
      key: 'admin',
      designationCode: 'SYS_ADMIN',
      unitCode: 'ADM-IT',
      headOf: null,
      login: {
        username: 'admin@demo.ssu',
        roleCode: 'SYSTEM_ADMIN',
        scope: 'GLOBAL',
        demonstrates: 'Configuration, roles, audit log',
      },
    },
  ];

  // A Dean for every faculty. Teaching staff route to "the respective Dean",
  // and "respective" is resolved by distance in the org tree — so one Dean for
  // the whole university would answer every request and prove nothing.
  for (const [code] of structure.faculties) {
    posts.push({
      key: `dean.${code}`,
      designationCode: 'DEAN',
      unitCode: code,
      headOf: code,
      login:
        code === 'FOM'
          ? {
              username: 'dean.mgmt@demo.ssu',
              roleCode: 'DEAN',
              scope: 'ORG_UNIT',
              demonstrates: 'Approving teaching staff; summer vacation quota warning',
            }
          : null,
    });
  }

  // A head for every administrative department, so ASM-13 has somewhere to
  // fall back to for the deliberately unmapped designations.
  for (const [code] of structure.adminDepartments) {
    if (posts.some((post) => post.headOf === code)) continue;
    posts.push({
      key: `hod.${code}`,
      designationCode: 'HOD_NT',
      unitCode: code,
      headOf: code,
      login:
        code === 'ADM-FIN'
          ? {
              username: 'hod.finance@demo.ssu',
              roleCode: 'HOD',
              scope: 'ORG_UNIT',
              demonstrates: 'Departmental scope, approving own team',
            }
          : null,
    });
  }

  // A head for every teaching department too. Teaching staff route by
  // designation, but their departments still need somebody to hold the post.
  for (const [code] of structure.teachingDepartments) {
    posts.push({
      key: `hod.${code}`,
      designationCode: 'PROFESSOR',
      unitCode: code,
      headOf: code,
      login: null,
    });
  }

  const created: DemoPerson[] = [];
  const logins: DemoLogin[] = [];
  const deans = new Map<string, string>();
  const heads = new Map<string, string>();
  let viceChancellorAffiliationId = '';

  const existingAccounts = new Set(
    unwrap(await getUserAccounts(actor), 'user accounts').map((account) => account.username),
  );

  for (const post of posts) {
    const designation = designationFor(post.designationCode);
    const unit = unitFor(post.unitCode);
    const gender = random.chance(0.4) ? 'FEMALE' : 'MALE';
    const name = generateName(random, gender, usedNames);
    const officialEmail = `${emailLocalPart(name, usedEmails)}@srisriuniversity.edu.in`;

    // Office holders are long-serving: their approval history has to look like
    // it predates the eighteen months of leave seeded around them.
    const dateOfJoining = addYears(today, -random.int(8, 20));

    const employee = unwrap(
      await withRetry(() =>
        createEmployee(actor, {
        firstName: name.firstName,
        middleName: name.middleName,
        lastName: name.lastName,
        dateOfBirth: addYears(dateOfJoining, -random.int(30, 42)),
        gender,
        personalMobile: mobileNumber(random),
        type: 'EMPLOYMENT',
        employmentCategory: 'REGULAR',
        cadre: designation.cadre,
        dateOfJoining,
        legalEntityId: structure.legalEntityId,
        orgUnitId: unit.id,
        designationId: designation.id,
        gradeId: designation.gradeId,
        locationId: structure.locationIds[0] ?? null,
        initialStatus: 'CONFIRMED',
          officialEmail,
          officialMobile: mobileNumber(random),
        }),
      ),
      `office holder ${post.key}`,
    );

    created.push({
      ...employee,
      displayName: `${name.firstName} ${name.lastName}`,
      gender,
      cadre: designation.cadre,
      employmentCategory: 'REGULAR',
      orgUnitCode: post.unitCode,
      designationCode: post.designationCode,
      dateOfJoining,
      officialEmail,
      status: 'CONFIRMED',
    });

    if (post.headOf !== null) {
      unwrap(
        await setUnitHead(actor, {
          orgUnitId: unitFor(post.headOf).id,
          headAffiliationId: employee.affiliationId,
          effectiveFrom: dateOfJoining,
        }),
        `head of ${post.headOf}`,
      );
      heads.set(post.headOf, employee.affiliationId);
    }

    if (post.designationCode === 'DEAN') deans.set(post.unitCode, employee.affiliationId);
    if (post.designationCode === 'VC') viceChancellorAffiliationId = employee.affiliationId;

    if (post.login !== null && !existingAccounts.has(post.login.username)) {
      const account = unwrap(
        await createUserAccount(actor, {
          personId: employee.personId,
          username: post.login.username,
          officialEmail,
          password: DEMO_PASSWORD,
        }),
        `account ${post.login.username}`,
      );

      unwrap(
        await assignRole(actor, {
          userAccountId: account.id,
          roleCode: post.login.roleCode,
          scopeType: post.login.scope,
          scopeId: post.login.scope === 'ORG_UNIT' ? unit.id : null,
          validFrom: dateOfJoining,
        }),
        `role ${post.login.roleCode}`,
      );

      logins.push({
        username: post.login.username,
        roleCode: post.login.roleCode,
        demonstrates: post.login.demonstrates,
        personName: `${name.firstName} ${name.lastName}`,
        designation: designation.name,
      });
    }
  }

  return { people: created, logins, deans, heads, viceChancellorAffiliationId };
}

/** Gives one of the seeded people a login, for the self-service demo accounts. */
export async function createDemoLogin(
  actor: Actor,
  person: DemoPerson,
  username: string,
  roleCode: string,
  demonstrates: string,
  designationName: string,
): Promise<DemoLogin> {
  const account = unwrap(
    await createUserAccount(actor, {
      personId: person.personId,
      username,
      officialEmail: person.officialEmail,
      password: DEMO_PASSWORD,
    }),
    `account ${username}`,
  );

  unwrap(
    await assignRole(actor, {
      userAccountId: account.id,
      roleCode,
      scopeType: 'SELF',
      validFrom: person.dateOfJoining,
    }),
    `role ${roleCode}`,
  );

  return {
    username,
    roleCode,
    demonstrates,
    personName: person.displayName,
    designation: designationName,
  };
}
