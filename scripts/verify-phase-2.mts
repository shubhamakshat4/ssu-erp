/**
 * Proves the Phase 2 acceptance criteria against the real database.
 *
 * The four criteria, in the PRD's words:
 *   - Tree renders to arbitrary depth and reparenting records history
 *   - A report as of last year shows the old department name after a rename
 *   - Cyclic parent assignment is rejected
 *   - Deactivating a unit with active staff is blocked with a clear message
 *
 * Idempotent: everything it creates is prefixed and removed at the end.
 *
 * Uses the application's Prisma singleton rather than its own client. Two
 * clients means two connection pools against the same Neon endpoint, and
 * under load they starve each other rather than sharing.
 */
import { wakeDatabase } from './wake-db';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { systemActor } from '../src/lib/session';
import { createAffiliation } from '../src/modules/platform/affiliation/api';
import { createPerson } from '../src/modules/platform/identity/api';
import {
  createOrgUnit,
  getAncestorUnitIds,
  getApprovingAuthorityChain,
  getApprovingAuthorityDesignation,
  getDescendantUnitIds,
  getDesignations,
  getLegalEntities,
  getOrgTree,
  getOrgUnitAsOf,
  getOrgUnitHistory,
  getUnitHead,
  renameOrgUnit,
  reparentOrgUnit,
  setOrgUnitStatus,
  setUnitHead,
  updateDesignation,
} from '../src/modules/platform/organisation/api';

const actor = systemActor({ displayName: 'Phase 2 verification' });

const MARKER = 'P2V';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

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

const created: { units: string[]; people: string[]; affiliations: string[] } = {
  units: [],
  people: [],
  affiliations: [],
};

async function unit(
  code: string,
  name: string,
  type: 'UNIVERSITY' | 'CAMPUS' | 'SCHOOL' | 'DEPARTMENT' | 'SUB_DEPARTMENT' | 'SECTION',
  parentId: string | null,
  legalEntityId: string,
  effectiveFrom = day('2020-01-01'),
) {
  const row = must(
    await createOrgUnit(actor, {
      legalEntityId,
      parentId,
      code: `${MARKER}-${code}`,
      name,
      type,
      effectiveFrom,
    }),
    `create unit ${code}`,
  );
  created.units.push(row.id);
  return row;
}

// ---------------------------------------------------------------------------

async function arbitraryDepthAndReparenting(legalEntityId: string): Promise<void> {
  console.log('\n  1. Tree renders to arbitrary depth and reparenting records history');

  const university = await unit('UNI', 'Verification University', 'UNIVERSITY', null, legalEntityId);
  const campus = await unit('CAMP', 'Verification Campus', 'CAMPUS', university.id, legalEntityId);
  const management = await unit('SCHM', 'School of Management', 'SCHOOL', campus.id, legalEntityId);
  const arts = await unit('SCHA', 'School of Arts', 'SCHOOL', campus.id, legalEntityId);
  const finance = await unit('DFIN', 'Finance', 'DEPARTMENT', management.id, legalEntityId);
  const analytics = await unit('SANA', 'Analytics', 'SUB_DEPARTMENT', finance.id, legalEntityId);

  const tree = must(await getOrgTree(actor, { legalEntityId }), 'org tree');

  const find = (nodes: readonly { unit: { id: string }; depth: number; children: readonly unknown[] }[], id: string): number | null => {
    for (const node of nodes) {
      if (node.unit.id === id) return node.depth;
      const found = find(node.children as never, id);
      if (found !== null) return found;
    }
    return null;
  };

  check('the tree nests five levels deep', find(tree, analytics.id) === 4, `depth ${find(tree, analytics.id)}`);
  check('a mid-level unit sits at its own depth', find(tree, management.id) === 2);

  const descendants = must(await getDescendantUnitIds(actor, campus.id), 'descendants');
  check(
    'descendants include the whole subtree',
    [management.id, arts.id, finance.id, analytics.id].every((id) => descendants.includes(id)),
  );
  check('descendants include the unit itself', descendants.includes(campus.id));

  const ancestors = must(await getAncestorUnitIds(actor, analytics.id), 'ancestors');
  check('ancestors run nearest-first to the root', ancestors[0] === finance.id && ancestors.at(-1) === university.id);

  // Reparent Analytics from Finance to the School of Arts.
  must(
    await reparentOrgUnit(actor, {
      orgUnitId: analytics.id,
      newParentId: arts.id,
      effectiveFrom: day('2026-03-01'),
    }),
    'reparent',
  );

  const history = must(await getOrgUnitHistory(actor, analytics.id), 'history after reparent');
  const opening = history.find((row) => row.changeReason === 'CREATION');
  const moved = history.find((row) => row.changeReason === 'REPARENT');

  check('reparenting recorded a history row', moved !== undefined);
  check('the original period was closed, not overwritten', opening?.effectiveTo !== null);
  check(
    'the original period still records the old parent',
    opening?.parentId === finance.id,
    `got ${opening?.parentId}`,
  );
  check('the new period records the new parent', moved?.parentId === arts.id);
  check(
    'the periods abut with no gap',
    opening?.effectiveTo !== null &&
      opening !== undefined &&
      moved !== undefined &&
      (moved.effectiveFrom.getTime() - (opening.effectiveTo as Date).getTime()) / 86_400_000 === 1,
  );

  const before = must(await getOrgUnitAsOf(actor, analytics.id, day('2026-02-01')), 'as-of before move');
  const after = must(await getOrgUnitAsOf(actor, analytics.id, day('2026-04-01')), 'as-of after move');
  check('the tree before the move shows the old parent', before.parentId === finance.id);
  check('the tree after the move shows the new parent', after.parentId === arts.id);
}

async function renameShowsHistoricalName(legalEntityId: string): Promise<void> {
  console.log('\n  2. A report as of last year shows the old department name after a rename');

  const root = await unit('RUNI', 'Rename Root', 'UNIVERSITY', null, legalEntityId);
  const department = await unit(
    'DCOM',
    'Department of Commerce',
    'DEPARTMENT',
    root.id,
    legalEntityId,
    day('2019-01-01'),
  );

  must(
    await renameOrgUnit(actor, {
      orgUnitId: department.id,
      name: 'Department of Commerce and Business Studies',
      effectiveFrom: day('2026-01-01'),
    }),
    'rename',
  );

  const lastYear = must(await getOrgUnitAsOf(actor, department.id, day('2025-06-01')), 'as-of last year');
  const today = must(await getOrgUnitAsOf(actor, department.id, day('2026-06-01')), 'as-of today');

  check('a report as of last year shows the old name', lastYear.name === 'Department of Commerce');
  check('a report as of today shows the new name', today.name === 'Department of Commerce and Business Studies');
  check('the code is unchanged by a rename', lastYear.code === today.code);

  const treeLastYear = must(await getOrgTree(actor, { legalEntityId, asOf: day('2025-06-01') }), 'tree last year');
  const flat: string[] = [];
  const walk = (nodes: readonly { unit: { name: string }; children: readonly unknown[] }[]): void => {
    for (const node of nodes) {
      flat.push(node.unit.name);
      walk(node.children as never);
    }
  };
  walk(treeLastYear);
  check('the whole tree resolves historically, not just a single unit', flat.includes('Department of Commerce'));

  // A backdated rename over a period already reported on would rewrite history.
  const backdated = await renameOrgUnit(actor, {
    orgUnitId: department.id,
    name: 'Retroactive Name',
    effectiveFrom: day('2020-01-01'),
  });
  check('a rename backdated over a closed period is rejected', isErr(backdated));

  const beforeExisting = await getOrgUnitAsOf(actor, department.id, day('2010-01-01'));
  check(
    'a date before the unit existed reports no record rather than guessing',
    isErr(beforeExisting) && beforeExisting.error.code === 'NO_EFFECTIVE_RECORD',
  );
}

async function cyclesRejected(legalEntityId: string): Promise<void> {
  console.log('\n  3. Cyclic parent assignment is rejected');

  const root = await unit('CUNI', 'Cycle Root', 'UNIVERSITY', null, legalEntityId);
  const middle = await unit('CMID', 'Cycle Middle', 'SCHOOL', root.id, legalEntityId);
  const leaf = await unit('CLEAF', 'Cycle Leaf', 'DEPARTMENT', middle.id, legalEntityId);

  const selfParent = await reparentOrgUnit(actor, {
    orgUnitId: middle.id,
    newParentId: middle.id,
    effectiveFrom: day('2026-05-01'),
  });
  check('a unit cannot become its own parent', isErr(selfParent));

  const underChild = await reparentOrgUnit(actor, {
    orgUnitId: middle.id,
    newParentId: leaf.id,
    effectiveFrom: day('2026-05-01'),
  });
  check('a unit cannot move beneath its own child', isErr(underChild));
  if (isErr(underChild)) {
    check('the refusal explains why', underChild.error.message.toLowerCase().includes('descendant'));
  }

  const underGrandchild = await reparentOrgUnit(actor, {
    orgUnitId: root.id,
    newParentId: leaf.id,
    effectiveFrom: day('2026-05-01'),
  });
  check('a unit cannot move beneath a distant descendant', isErr(underGrandchild));

  // The database must hold the line even when the service is bypassed.
  let constraintHeld = false;
  try {
    await db.$executeRaw`UPDATE "org_unit" SET "parent_id" = "id" WHERE "id" = ${middle.id}::uuid`;
  } catch {
    constraintHeld = true;
  }
  check('the database rejects a direct self-parent update', constraintHeld);

  const stillSound = must(await getOrgUnitAsOf(actor, middle.id, day('2026-06-01')), 'unit after refusals');
  check('the tree is unchanged after the refusals', stillSound.parentId === root.id);
}

async function deactivationBlocked(legalEntityId: string): Promise<void> {
  console.log('\n  4. Deactivating a unit with active staff is blocked with a clear message');

  const root = await unit('DUNI', 'Deactivation Root', 'UNIVERSITY', null, legalEntityId);
  const school = await unit('DSCH', 'Deactivation School', 'SCHOOL', root.id, legalEntityId);
  const department = await unit('DDEP', 'Deactivation Department', 'DEPARTMENT', school.id, legalEntityId);

  const person = must(
    await createPerson(actor, { firstName: MARKER, lastName: 'Staffer' }),
    'create person',
  );
  created.people.push(person.id);

  const affiliation = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2024-01-01'),
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: department.id },
    }),
    'create affiliation',
  );
  created.affiliations.push(affiliation.id);

  const withStaff = await setOrgUnitStatus(actor, { orgUnitId: department.id, status: 'INACTIVE' });
  check('deactivating a unit with staff is blocked', isErr(withStaff));
  if (isErr(withStaff)) {
    check('the message names the unit', withStaff.error.message.includes('Deactivation Department'));
    check(
      'the message says how many people are assigned',
      withStaff.error.details?.[0]?.message.includes('1 person is') === true,
      withStaff.error.details?.[0]?.message ?? '(no detail)',
    );
  }

  const withChildren = await setOrgUnitStatus(actor, { orgUnitId: school.id, status: 'INACTIVE' });
  check('deactivating a unit with active sub-units is blocked', isErr(withChildren));
  if (isErr(withChildren)) {
    check(
      'the message says how many sub-units are in the way',
      withChildren.error.details?.some((detail) => detail.message.includes('sub-unit')) === true,
    );
  }

  const empty = await unit('DEMP', 'Empty Department', 'DEPARTMENT', school.id, legalEntityId);
  const emptyResult = await setOrgUnitStatus(actor, { orgUnitId: empty.id, status: 'INACTIVE' });
  check('an empty unit deactivates cleanly', !isErr(emptyResult));

  // Headcount rolls up through the tree.
  const tree = must(await getOrgTree(actor, { legalEntityId }), 'tree with headcount');
  const findNode = (
    nodes: readonly { unit: { id: string }; headcount: number; rollupHeadcount: number; children: readonly unknown[] }[],
    id: string,
  ): { headcount: number; rollupHeadcount: number } | null => {
    for (const node of nodes) {
      if (node.unit.id === id) return node;
      const found = findNode(node.children as never, id);
      if (found !== null) return found;
    }
    return null;
  };

  check('the department reports its own headcount', findNode(tree, department.id)?.headcount === 1);
  check('the school rolls up the headcount beneath it', findNode(tree, school.id)?.rollupHeadcount === 1);
  check('the school has nobody assigned directly', findNode(tree, school.id)?.headcount === 0);

  // Unit head, which the ASM-13 approval fallback depends on.
  must(
    await setUnitHead(actor, {
      orgUnitId: department.id,
      headAffiliationId: affiliation.id,
      effectiveFrom: day('2026-02-01'),
    }),
    'set head',
  );
  const headNow = must(await getUnitHead(actor, department.id, day('2026-06-01')), 'head now');
  const headBefore = must(await getUnitHead(actor, department.id, day('2026-01-01')), 'head before');
  check('the unit head resolves as of a date', headNow === affiliation.id);
  check('before the head was appointed, there was none', headBefore === null);
}

async function approvingAuthority(): Promise<void> {
  console.log('\n  Supporting: the Leave Policy 3.3 approving-authority mapping');

  const designations = must(await getDesignations(actor, true), 'designations');
  const byCode = new Map(designations.map((row) => [row.code, row]));

  const professor = byCode.get('PROFESSOR');
  const dean = byCode.get('DEAN');
  const vc = byCode.get('VC');
  const hodNt = byCode.get('HOD_NT');
  const warden = byCode.get('HOSTEL_WARDEN');

  check('the seeded designations are present', professor !== undefined && dean !== undefined);

  if (professor !== undefined) {
    const authority = must(await getApprovingAuthorityDesignation(actor, professor.id), 'professor authority');
    check('teaching staff are approved by their Dean', authority?.code === 'DEAN');
  }

  if (dean !== undefined) {
    const authority = must(await getApprovingAuthorityDesignation(actor, dean.id), 'dean authority');
    check('a Dean is approved by the Vice Chancellor', authority?.code === 'VC');
  }

  if (hodNt !== undefined) {
    const authority = must(await getApprovingAuthorityDesignation(actor, hodNt.id), 'hod authority');
    check('a non-teaching HOD is approved by Director – Operations', authority?.code === 'DIR_OPS');
  }

  if (warden !== undefined) {
    const authority = must(await getApprovingAuthorityDesignation(actor, warden.id), 'warden authority');
    check('an unmapped designation has no explicit authority, so ASM-13 applies', authority === null);
  }

  if (professor !== undefined) {
    const chain = must(await getApprovingAuthorityChain(actor, professor.id), 'chain');
    check(
      'the chain runs Professor → Dean → VC → President',
      chain.map((row) => row.code).join(' → ') === 'DEAN → VC → PRESIDENT',
      chain.map((row) => row.code).join(' → '),
    );
  }

  // A mapping that loops would leave a leave request undecided forever.
  if (vc !== undefined && professor !== undefined) {
    const looped = await updateDesignation(actor, {
      designationId: vc.id,
      approvingAuthorityDesignationId: professor.id,
    });
    check('a mapping that closes a loop is rejected', isErr(looped));

    const stillCorrect = must(await getApprovingAuthorityDesignation(actor, vc.id), 're-read vc');
    check('the refused mapping did not take effect', stillCorrect?.code === 'PRESIDENT');
  }
}

async function cleanup(): Promise<void> {
  // Sweep by marker rather than only by what this run recorded. A run that dies
  // between creating a unit and reaching cleanup — a dropped connection, a
  // throw in a check — would otherwise leave a code behind that the next run
  // collides with, and the script would stay broken until someone deleted the
  // row by hand.
  const stray = await db.orgUnit.findMany({
    where: { code: { startsWith: MARKER } },
    select: { id: true },
  });
  for (const row of stray) if (!created.units.includes(row.id)) created.units.push(row.id);

  const affiliationIds = created.affiliations;
  const assignments = await db.affiliationAssignment.findMany({
    where: { affiliationId: { in: affiliationIds } },
    select: { id: true },
  });
  const statuses = await db.employmentStatusHistory.findMany({
    where: { affiliationId: { in: affiliationIds } },
    select: { id: true },
  });
  const histories = await db.orgUnitHistory.findMany({
    where: { orgUnitId: { in: created.units } },
    select: { id: true },
  });

  const auditIds = [
    ...created.people,
    ...created.units,
    ...affiliationIds,
    ...assignments.map((row) => row.id),
    ...statuses.map((row) => row.id),
    ...histories.map((row) => row.id),
  ];

  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: affiliationIds } } });
  await db.affiliation.deleteMany({ where: { id: { in: affiliationIds } } });
  await db.person.deleteMany({ where: { id: { in: created.people } } });
  await db.orgUnitHistory.deleteMany({ where: { orgUnitId: { in: created.units } } });
  // Children first, or the restrict on parent_id refuses.
  for (let pass = 0; pass < 8; pass += 1) {
    await db.orgUnit.deleteMany({
      where: { id: { in: created.units }, children: { none: {} } },
    });
  }
  await db.auditLog.deleteMany({ where: { entityId: { in: auditIds } } });

  const leftover = await db.orgUnit.count({ where: { code: { startsWith: MARKER } } });
  console.log(`\n  Cleaned up. ${leftover === 0 ? 'No scratch units remain.' : `${leftover} scratch units remain.`}`);
}

async function main(): Promise<void> {
  console.log('Phase 2 acceptance — Organisation');
  await wakeDatabase();

  const entities = must(await getLegalEntities(actor), 'legal entities');
  const entity = entities[0];
  if (entity === undefined) {
    throw new Error('No legal entity. Run `pnpm seed` first.');
  }

  try {
    await arbitraryDepthAndReparenting(entity.id);
    await renameShowsHistoricalName(entity.id);
    await cyclesRejected(entity.id);
    await deactivationBlocked(entity.id);
    await approvingAuthority();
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
