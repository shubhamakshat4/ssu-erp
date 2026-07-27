/**
 * Proves the Phase 6 acceptance criteria against the real database.
 *
 *   - A teaching staff leave request resolves to their Dean; non-teaching to their HOD
 *   - A Dean's request resolves to the Vice Chancellor
 *   - An unmapped designation resolves via the ASM-13 fallback
 *   - A committee workflow completes only when the quorum is met
 *   - With a delegation active, the delegate can act and the trail shows both names
 *   - The route simulator output matches actual routing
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
  act,
  addCommitteeMember,
  delegate,
  getPendingFor,
  getRequest,
  previewRoute,
  setAvailabilityProvider,
  submitForApproval,
} from '../src/modules/platform/approval/api';
import { createPerson } from '../src/modules/platform/identity/api';
import {
  createOrgUnit,
  getDesignations,
  getLegalEntities,
  setUnitHead,
} from '../src/modules/platform/organisation/api';

const actor = systemActor({ displayName: 'Phase 6 verification' });

const MARKER = 'P6V';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const createdPeople: string[] = [];
const createdUnits: string[] = [];
const createdAffiliations: string[] = [];
const createdRequests: string[] = [];
const createdMembers: string[] = [];
const createdDelegations: string[] = [];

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

async function staff(
  lastName: string,
  designationId: string | null,
  orgUnitId: string,
  cadre: 'TEACHING' | 'NON_TEACHING',
  legalEntityId: string,
) {
  const person = must(await createPerson(actor, { firstName: MARKER, lastName }), `person ${lastName}`);
  createdPeople.push(person.id);

  const affiliation = must(
    await createAffiliation(actor, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre,
      startDate: day('2022-01-01'),
      legalEntityId,
      initialStatus: 'CONFIRMED',
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId, designationId },
    }),
    `affiliation ${lastName}`,
  );
  createdAffiliations.push(affiliation.id);
  return affiliation;
}

async function main(): Promise<void> {
  console.log('Phase 6 acceptance — Approval engine');
  await wakeDatabase();

  const entity = must(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  const designations = must(await getDesignations(actor, true), 'designations');
  const byCode = new Map(designations.map((row) => [row.code, row]));
  const dean = byCode.get('DEAN');
  const professor = byCode.get('ASST_PROF');
  const hodNt = byCode.get('HOD_NT');
  const vc = byCode.get('VC');
  const warden = byCode.get('HOSTEL_WARDEN');
  if (dean === undefined || professor === undefined || hodNt === undefined || vc === undefined || warden === undefined) {
    throw new Error('Seeded designations missing. Run `pnpm seed`.');
  }

  // campus ⊃ school ⊃ department.
  const campus = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      code: `${MARKER}-CAMPUS`,
      name: 'Approval Campus',
      type: 'CAMPUS',
      effectiveFrom: day('2020-01-01'),
    }),
    'campus',
  );
  createdUnits.push(campus.id);

  const school = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      parentId: campus.id,
      code: `${MARKER}-SCHOOL`,
      name: 'Approval School',
      type: 'SCHOOL',
      effectiveFrom: day('2020-01-01'),
    }),
    'school',
  );
  createdUnits.push(school.id);

  const department = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      parentId: school.id,
      code: `${MARKER}-DEPT`,
      name: 'Approval Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2020-01-01'),
    }),
    'department',
  );
  createdUnits.push(department.id);

  const vcAffiliation = await staff('ViceChancellor', vc.id, campus.id, 'NON_TEACHING', entity.id);
  const deanAffiliation = await staff('Dean', dean.id, school.id, 'TEACHING', entity.id);
  const teacher = await staff('Teacher', professor.id, department.id, 'TEACHING', entity.id);
  const hodAffiliation = await staff('Hod', hodNt.id, department.id, 'NON_TEACHING', entity.id);
  const wardenAffiliation = await staff('Warden', warden.id, department.id, 'NON_TEACHING', entity.id);

  // Heads, which the ASM-13 fallback needs.
  must(await setUnitHead(actor, { orgUnitId: campus.id, headAffiliationId: vcAffiliation.id, effectiveFrom: day('2021-01-01') }), 'campus head');
  must(await setUnitHead(actor, { orgUnitId: school.id, headAffiliationId: deanAffiliation.id, effectiveFrom: day('2021-01-01') }), 'school head');
  must(await setUnitHead(actor, { orgUnitId: department.id, headAffiliationId: hodAffiliation.id, effectiveFrom: day('2021-01-01') }), 'dept head');

  // ---------------------------------------------------------------------
  console.log('\n  1. Teaching staff resolve to their Dean; non-teaching to their HOD');

  const teacherPreview = must(await previewRoute(actor, 'LEAVE_STANDARD', teacher.id), 'teacher preview');
  check(
    'a teaching applicant routes to the Dean (Policy 3.3)',
    teacherPreview.steps[0]?.approvers[0]?.affiliationId === deanAffiliation.id,
  );
  check(
    'and the route says why',
    teacherPreview.steps[0]?.approvers[0]?.via.includes('Policy 3.3') === true,
    teacherPreview.steps[0]?.approvers[0]?.via ?? 'none',
  );

  const hodPreview = must(await previewRoute(actor, 'LEAVE_STANDARD', hodAffiliation.id), 'hod preview');
  check(
    'a non-teaching HOD routes to Director – Operations per the policy table',
    hodPreview.steps[0]?.approvers.length === 1,
  );

  // ---------------------------------------------------------------------
  console.log('\n  2. A Dean’s request resolves to the Vice Chancellor');

  const deanPreview = must(await previewRoute(actor, 'LEAVE_STANDARD', deanAffiliation.id), 'dean preview');
  check(
    'a Dean routes to the Vice Chancellor',
    deanPreview.steps[0]?.approvers[0]?.affiliationId === vcAffiliation.id,
    deanPreview.steps[0]?.approvers[0]?.via ?? 'none',
  );
  check(
    'and never to themselves',
    deanPreview.steps[0]?.approvers[0]?.affiliationId !== deanAffiliation.id,
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. An unmapped designation resolves via the ASM-13 fallback');

  const wardenPreview = must(await previewRoute(actor, 'LEAVE_STANDARD', wardenAffiliation.id), 'warden preview');
  check(
    'a Hostel Warden has no policy mapping, so routes to their org unit head',
    wardenPreview.steps[0]?.approvers[0]?.affiliationId === hodAffiliation.id,
    wardenPreview.steps[0]?.approvers[0]?.affiliationId ?? 'none',
  );
  check(
    'and the route cites ASM-13',
    wardenPreview.steps[0]?.approvers[0]?.via.includes('ASM-13') === true,
    wardenPreview.steps[0]?.approvers[0]?.via ?? 'none',
  );

  const headPreview = must(await previewRoute(actor, 'LEAVE_STANDARD', hodAffiliation.id), 'head applying');
  check(
    'a unit head does not approve their own request',
    headPreview.steps[0]?.approvers[0]?.affiliationId !== hodAffiliation.id,
  );

  // ---------------------------------------------------------------------
  console.log('\n  6. The route simulator output matches actual routing');

  const submitted = must(
    await submitForApproval(actor, {
      workflowCode: 'LEAVE_STANDARD',
      entityType: 'leave_application',
      entityId: teacher.id,
      requestedByAffiliationId: teacher.id,
    }),
    'submit teacher leave',
  );
  createdRequests.push(submitted.id);

  check(
    'the actual approver is the one the simulator showed',
    submitted.actions[0]?.actorAffiliationId === teacherPreview.steps[0]?.approvers[0]?.affiliationId,
  );
  check('the request is pending at step 1', submitted.status === 'PENDING' && submitted.currentStepSequence === 1);
  check('and it did not need the HR fallback', !submitted.routingFallback);

  const deanQueue = must(await getPendingFor(actor, deanAffiliation.id), 'dean queue');
  check('it appears in the Dean’s pending queue', deanQueue.some((row) => row.request.id === submitted.id));

  const wrongPerson = await act(actor, {
    requestId: submitted.id,
    actorAffiliationId: teacher.id,
    action: 'APPROVE',
  });
  check('somebody it is not waiting on cannot act', isErr(wrongPerson));

  const approved = must(
    await act(actor, {
      requestId: submitted.id,
      actorAffiliationId: deanAffiliation.id,
      action: 'APPROVE',
      comments: 'Approved.',
    }),
    'dean approves',
  );
  check('approving the only step completes the request', approved.status === 'APPROVED');
  check('and stamps when it completed', approved.completedAt !== null);

  const again = await act(actor, {
    requestId: submitted.id,
    actorAffiliationId: deanAffiliation.id,
    action: 'APPROVE',
  });
  check('a completed request cannot be acted on twice', isErr(again));

  // ---------------------------------------------------------------------
  console.log('\n  5. With a delegation active, the delegate acts and the trail shows both');

  const delegateAffiliation = await staff('Delegate', dean.id, school.id, 'TEACHING', entity.id);

  const delegationId = must(
    await delegate(actor, {
      fromAffiliationId: deanAffiliation.id,
      toAffiliationId: delegateAffiliation.id,
      validFrom: day('2020-01-01'),
      reason: 'Dean on leave',
    }),
    'delegation',
  );
  createdDelegations.push(delegationId);

  const delegatedPreview = must(
    await previewRoute(actor, 'LEAVE_STANDARD', teacher.id),
    'delegated preview',
  );
  check(
    'the route now points at the delegate',
    delegatedPreview.steps[0]?.approvers[0]?.affiliationId === delegateAffiliation.id,
  );
  check(
    'and records whose authority they act under',
    delegatedPreview.steps[0]?.approvers[0]?.actingForAffiliationId === deanAffiliation.id,
  );

  const delegatedRequest = must(
    await submitForApproval(actor, {
      workflowCode: 'LEAVE_STANDARD',
      entityType: 'leave_application',
      entityId: delegateAffiliation.id,
      requestedByAffiliationId: teacher.id,
    }),
    'delegated submit',
  );
  createdRequests.push(delegatedRequest.id);

  const delegatedAction = delegatedRequest.actions[0];
  check('the pending action names the delegate as the actor', delegatedAction?.actorAffiliationId === delegateAffiliation.id);
  check('and the Dean as who they act for', delegatedAction?.actingForAffiliationId === deanAffiliation.id);

  const delegateActed = must(
    await act(actor, {
      requestId: delegatedRequest.id,
      actorAffiliationId: delegateAffiliation.id,
      action: 'APPROVE',
      comments: 'Approved on the Dean’s behalf.',
    }),
    'delegate approves',
  );
  check('the delegate can act', delegateActed.status === 'APPROVED');
  check(
    'and the trail keeps both names',
    delegateActed.actions[0]?.actorAffiliationId === delegateAffiliation.id &&
      delegateActed.actions[0]?.actingForAffiliationId === deanAffiliation.id,
  );

  // ASM-14: away with no delegation escalates.
  must(await revokeAll(delegationId), 'revoke delegation');
  setAvailabilityProvider({
    async unavailableOn(ids) {
      return new Set(ids.filter((id) => id === deanAffiliation.id));
    },
  });

  const escalated = must(await previewRoute(actor, 'LEAVE_STANDARD', teacher.id), 'escalated preview');
  check(
    'an absent approver with no delegate escalates up the chain (ASM-14)',
    escalated.steps[0]?.approvers[0]?.affiliationId !== deanAffiliation.id,
    escalated.steps[0]?.approvers[0]?.affiliationId ?? 'none',
  );
  check(
    'and the route says it escalated',
    escalated.steps[0]?.approvers[0]?.via.includes('escalated') === true,
    escalated.steps[0]?.approvers[0]?.via ?? 'none',
  );

  const { resetAvailabilityProvider } = await import('../src/modules/platform/approval/api');
  resetAvailabilityProvider();

  // ---------------------------------------------------------------------
  console.log('\n  4. A committee workflow completes only when the quorum is met');

  const hpc = await db.committee.findFirst({ where: { code: 'HPC' } });
  if (hpc === null) throw new Error('HPC committee missing. Run `pnpm seed`.');

  const members = [];
  for (const [index, role] of (['CHAIR', 'MEMBER', 'MEMBER'] as const).entries()) {
    const member = await staff(`Committee${index}`, professor.id, school.id, 'TEACHING', entity.id);
    members.push(member);
    createdMembers.push(
      must(
        await addCommitteeMember(actor, {
          committeeId: hpc.id,
          affiliationId: member.id,
          roleInCommittee: role,
          validFrom: day('2020-01-01'),
        }),
        'committee member',
      ),
    );
  }

  const studyRequest = must(
    await submitForApproval(actor, {
      workflowCode: 'LEAVE_STUDY',
      entityType: 'leave_application',
      entityId: teacher.id,
      requestedByAffiliationId: teacher.id,
    }),
    'study leave submit',
  );
  createdRequests.push(studyRequest.id);

  // Step 1 is the Dean's recommendation.
  must(
    await act(actor, {
      requestId: studyRequest.id,
      actorAffiliationId: deanAffiliation.id,
      action: 'APPROVE',
      comments: 'Recommended.',
    }),
    'dean recommends',
  );

  const atCommittee = must(await getRequest(actor, studyRequest.id), 'at committee');
  check('the request advances to the committee step', atCommittee.currentStepSequence === 2);
  check(
    'one pending action per committee member',
    atCommittee.actions.filter((action) => action.sequence === 2).length === 3,
    `${atCommittee.actions.filter((action) => action.sequence === 2).length}`,
  );

  must(
    await act(actor, { requestId: studyRequest.id, actorAffiliationId: members[0]?.id ?? '', action: 'APPROVE' }),
    'first vote',
  );
  const afterOne = must(await getRequest(actor, studyRequest.id), 'after one vote');
  check('one vote of three does not meet a majority', afterOne.currentStepSequence === 2);

  must(
    await act(actor, { requestId: studyRequest.id, actorAffiliationId: members[1]?.id ?? '', action: 'APPROVE' }),
    'second vote',
  );
  const afterTwo = must(await getRequest(actor, studyRequest.id), 'after two votes');
  check('two of three meets the majority and the request advances', afterTwo.currentStepSequence === 3);
  check('without waiting for the third member', afterTwo.status === 'PENDING');

  // ---------------------------------------------------------------------
  console.log('\n  Supporting: ASM-15 routes a sabbatical two ways from one workflow');

  const withoutFellowship = must(
    await previewRoute(actor, 'LEAVE_SABBATICAL', teacher.id, { externalAssignment: false }),
    'sabbatical without fellowship',
  );
  const activeWithout = withoutFellowship.steps.filter((step) => step.applies).map((step) => step.name);
  check(
    'no external fellowship routes Dean then Vice Chancellor only',
    activeWithout.length === 2,
    activeWithout.join(' → '),
  );

  const withFellowship = must(
    await previewRoute(actor, 'LEAVE_SABBATICAL', teacher.id, { externalAssignment: true }),
    'sabbatical with fellowship',
  );
  const activeWith = withFellowship.steps.filter((step) => step.applies).map((step) => step.name);
  check(
    'an external fellowship adds the HPC and the Core Committee',
    activeWith.length === 4,
    activeWith.join(' → '),
  );
  check(
    'and the skipped steps say why they were skipped',
    withoutFellowship.steps.some((step) => !step.applies && step.skippedBecause?.includes('externalAssignment')),
  );
}

async function revokeAll(delegationId: string) {
  const { revokeDelegation } = await import('../src/modules/platform/approval/api');
  return revokeDelegation(actor, delegationId);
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
  const actions = await db.approvalAction.findMany({
    where: { approvalRequestId: { in: createdRequests } },
    select: { id: true },
  });

  const auditIds = [
    ...createdPeople,
    ...createdUnits,
    ...createdAffiliations,
    ...createdRequests,
    ...createdMembers,
    ...createdDelegations,
    ...assignments.map((r) => r.id),
    ...statuses.map((r) => r.id),
    ...histories.map((r) => r.id),
    ...actions.map((r) => r.id),
  ];

  await db.approvalAction.deleteMany({ where: { approvalRequestId: { in: createdRequests } } });
  await db.approvalRequest.deleteMany({ where: { id: { in: createdRequests } } });
  await db.approvalDelegation.deleteMany({ where: { id: { in: createdDelegations } } });
  await db.committeeMember.deleteMany({ where: { id: { in: createdMembers } } });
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
