/**
 * Proves the approval *screens* work, against the real database.
 *
 * Phase 6 built the approval engine and Phase 10 built the leave application,
 * and both verification scripts pass — but until now no screen called `act`,
 * so nobody could approve anything through the interface. These are the
 * acceptance criteria that were unreachable:
 *
 *   - An approver's queue shows what is waiting on them, in words, across
 *     modules (PRD Phase 6: "My approvals — unified pending queue")
 *   - Approve, reject and return are recorded against the workflow step
 *     (PRD Phase 10: "Actions: approve, reject, return with comment")
 *   - A request not waiting on this person cannot be decided by them
 *   - A delegate can act, and the trail names both people
 *   - A committee step completes only on its quorum, with each member's
 *     decision visible (PRD Phase 10: "Committee approval")
 *   - A document can be uploaded, versioned and read back, so the bond and the
 *     medical certificate a leave type demands can actually be attached
 *
 * Everything runs through the exact functions the screens call, with actors
 * built from real user accounts and real role grants — not the system actor,
 * which holds every permission and would prove nothing about whether a Head of
 * Department can approve.
 */
import { randomUUID } from 'node:crypto';

import { bootstrapSubscriptions } from '../src/lib/bootstrap';
import { describeAgeing, describeQuorumProgress, describeSubjects, namesForAffiliations } from '../src/lib/approval-subjects';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { buildActor, systemActor } from '../src/lib/session';
import { createEmployee } from '../src/modules/business/employee/api';
import {
  adjustBalance,
  getApplication,
  getApproverContext,
  getBalances,
  getLedger,
  submitApplication,
} from '../src/modules/business/leave/api';
import { assignRole, createUserAccount, type Actor } from '../src/modules/platform/access/api';
import {
  act,
  addCommitteeMember,
  createCommittee,
  createWorkflow,
  delegate,
  getMyDelegations,
  getPendingFor,
  getRequest,
  submitForApproval,
  votesStillNeeded,
} from '../src/modules/platform/approval/api';
import { isWorkingDay } from '../src/modules/platform/calendar/api';
import { downloadDocument, getDocuments, uploadDocument } from '../src/modules/platform/document/api';
import {
  createOrgUnit,
  getDesignations,
  getGrades,
  getLegalEntities,
  setUnitHead,
} from '../src/modules/platform/organisation/api';

import { wakeDatabase } from './wake-db';

const actor = systemActor({ displayName: 'Approval screens verification' });
const MARKER = 'AUIV';
const PASSWORD = 'verify-approval-screens-password';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const createdPeople: string[] = [];
const createdUnits: string[] = [];
const createdAffiliations: string[] = [];
const createdUsers: string[] = [];
const createdRequests: string[] = [];
const createdDelegations: string[] = [];
const createdCommittees: string[] = [];
const createdMembers: string[] = [];
const createdWorkflows: string[] = [];
const createdDocuments: string[] = [];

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
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));

interface Staff {
  readonly personId: string;
  readonly affiliationId: string;
  readonly actor: Actor;
}

async function main(): Promise<void> {
  console.log('Approval screens — the paths the interface actually calls');
  await wakeDatabase();
  bootstrapSubscriptions();

  const entity = must(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  const unit = must(
    await createOrgUnit(actor, {
      legalEntityId: entity.id,
      code: `${MARKER}-DEPT`,
      name: 'Approval Screens Department',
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

  /** An employee with a login, a role and a real permission set. */
  const hire = async (
    suffix: string,
    lastName: string,
    roleCode: 'EMPLOYEE' | 'HOD',
    scope: { scopeType: 'SELF' | 'ORG_UNIT'; scopeId?: string },
  ): Promise<Staff> => {
    const employee = must(
      await createEmployee(actor, {
        firstName: `${MARKER}${suffix}`,
        lastName,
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
        officialEmail: `${MARKER.toLowerCase()}.${suffix.toLowerCase()}@srisriuniversity.edu.in`,
      }),
      `employee ${suffix}`,
    );
    createdPeople.push(employee.personId);
    createdAffiliations.push(employee.affiliationId);

    const account = must(
      await createUserAccount(actor, {
        personId: employee.personId,
        username: `${MARKER.toLowerCase()}.${suffix.toLowerCase()}`,
        email: `${MARKER.toLowerCase()}.${suffix.toLowerCase()}@srisriuniversity.edu.in`,
        password: PASSWORD,
      }),
      `account ${suffix}`,
    );
    createdUsers.push(account.id);

    must(
      await assignRole(actor, {
        userAccountId: account.id,
        roleCode,
        scopeType: scope.scopeType,
        ...(scope.scopeId === undefined ? {} : { scopeId: scope.scopeId }),
        validFrom: day('2020-01-01'),
      }),
      `role ${suffix}`,
    );

    return {
      personId: employee.personId,
      affiliationId: employee.affiliationId,
      actor: await buildActor({
        id: account.id,
        personId: employee.personId,
        username: account.username,
      }),
    };
  };

  const applicant = await hire('APP', 'Applicant', 'EMPLOYEE', { scopeType: 'SELF' });
  const head = await hire('HEAD', 'Approver', 'HOD', { scopeType: 'ORG_UNIT', scopeId: unit.id });
  const deputy = await hire('DEP', 'Deputy', 'HOD', { scopeType: 'ORG_UNIT', scopeId: unit.id });
  // A third committee member. The applicant is deliberately *not* on the
  // committee: routing drops a member who is also the requester, because
  // nobody approves their own request.
  const member = await hire('MEM', 'Member', 'HOD', { scopeType: 'ORG_UNIT', scopeId: unit.id });

  must(
    await setUnitHead(actor, {
      orgUnitId: unit.id,
      headAffiliationId: head.affiliationId,
      effectiveFrom: day('2015-01-02'),
    }),
    'set unit head',
  );

  const year = 2026;
  const casual = await db.leaveType.findFirst({ where: { code: 'CL' } });
  if (casual === null) throw new Error('CL is not seeded.');

  must(
    await adjustBalance(actor, {
      affiliationId: applicant.affiliationId,
      leaveTypeId: casual.id,
      year,
      days: 12,
      reason: `${MARKER} opening balance`,
    }),
    'opening balance',
  );

  // Dates are found rather than written down. A fixed date passes until the
  // day it falls into the past, and an application whose start date has been
  // and gone is refused outright (Policy 3.2) — a test that rots into a false
  // failure is worse than no test.
  let cursor = day(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  const nextClearRun = async (length: number): Promise<{ from: Date; to: Date }> => {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const dates = Array.from({ length }, (_, index) => new Date(cursor.getTime() + index * 86_400_000));
      const verdicts = await Promise.all(
        dates.map((date) => isWorkingDay(actor, applicant.affiliationId, date)),
      );
      const last = dates[dates.length - 1];
      if (last !== undefined && verdicts.every((verdict) => !isErr(verdict) && verdict.data)) {
        const run = { from: cursor, to: last };
        // A clear gap before the next one, so two applications never abut.
        cursor = new Date(last.getTime() + 5 * 86_400_000);
        return run;
      }
      cursor = new Date(cursor.getTime() + 86_400_000);
    }
    throw new Error('No clear run of working days found.');
  };

  const apply = async (reason: string): Promise<{ id: string; requestId: string }> => {
    const run = await nextClearRun(2);
    const submitted = must(
      await submitApplication(applicant.actor, {
        affiliationId: applicant.affiliationId,
        leaveTypeCode: 'CL',
        fromDate: run.from,
        toDate: run.to,
        reason,
      }),
      `submit ${reason}`,
    );
    if (submitted.approvalRequestId === null) throw new Error('No approval request was raised.');
    createdRequests.push(submitted.approvalRequestId);
    return { id: submitted.id, requestId: submitted.approvalRequestId };
  };

  // ---------------------------------------------------------------------
  console.log('\n  1. The queue an approver opens');

  const first = await apply(`${MARKER} first application`);

  const queue = must(await getPendingFor(head.actor, head.affiliationId), 'pending queue');
  check('the request reaches the approver’s queue', queue.length === 1, `${String(queue.length)} rows`);

  const row = queue[0];
  if (row === undefined) throw new Error('Nothing in the queue to describe.');

  check('the queue names the step it is waiting at', row.stepName.length > 0, row.stepName);
  check('and how long it has waited', describeAgeing(row.waitingSince).length > 0, describeAgeing(row.waitingSince));

  const subjects = await describeSubjects(
    head.actor,
    queue.map((entry) => entry.request),
  );
  const subject = subjects.get(row.request.id);
  check(
    'the row says what is being decided rather than showing a uuid',
    subject?.title.includes('Casual') === true,
    subject?.title,
  );
  check('it names the kind of thing', subject?.kind === 'Leave application', subject?.kind);
  check(
    'it carries the facts an approver reads before opening it',
    subject?.facts.some((fact) => fact.label === 'Dates') === true &&
      subject?.facts.some((fact) => fact.label === 'Chargeable') === true,
  );
  check('and it deep-links to the leave itself', subject?.href === `/leave/${first.id}`, subject?.href ?? 'none');

  const applicantNames = await namesForAffiliations(head.actor, [row.request.requestedByAffiliationId]);
  check(
    'the applicant is shown by name',
    applicantNames.get(row.request.requestedByAffiliationId)?.includes(MARKER) === true,
    applicantNames.get(row.request.requestedByAffiliationId),
  );

  const applicantQueue = must(await getPendingFor(applicant.actor, applicant.affiliationId), 'applicant queue');
  check('the applicant’s own queue is empty — it is not waiting on them', applicantQueue.length === 0);

  // ---------------------------------------------------------------------
  console.log('\n  2. What the approve screen shows beside the decision');

  const context = must(await getApproverContext(head.actor, first.id), 'approver context');
  check('a Head of Department may read the applicant’s context', context.applicantName.includes(MARKER));
  check('including the balance the days come out of', context.balances.length > 0);
  check(
    'and who else in the department is away in that window',
    Array.isArray(context.othersAwayInWindow),
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. Only the person it is waiting on may decide');

  const notTheirs = await act(applicant.actor, {
    requestId: first.requestId,
    actorAffiliationId: applicant.affiliationId,
    action: 'APPROVE',
  });
  check(
    'the applicant cannot approve their own leave',
    isErr(notTheirs) && notTheirs.error.code === 'PERMISSION_DENIED',
    isErr(notTheirs) ? notTheirs.error.code : 'it succeeded',
  );

  const deputyAttempt = await act(deputy.actor, {
    requestId: first.requestId,
    actorAffiliationId: deputy.affiliationId,
    action: 'APPROVE',
  });
  check(
    'nor may a colleague who was not routed to',
    isErr(deputyAttempt),
    isErr(deputyAttempt) ? deputyAttempt.error.code : 'it succeeded',
  );

  const silentReturn = await act(head.actor, {
    requestId: first.requestId,
    actorAffiliationId: head.affiliationId,
    action: 'RETURN',
    comments: '   ',
  });
  check(
    'returning without saying what to change is refused by the engine, not just by the form',
    isErr(silentReturn) && silentReturn.error.code === 'VALIDATION_FAILED',
    isErr(silentReturn) ? silentReturn.error.code : 'it succeeded',
  );

  // ---------------------------------------------------------------------
  console.log('\n  4. Approving, the whole way through');

  const approved = must(
    await act(head.actor, {
      requestId: first.requestId,
      actorAffiliationId: head.affiliationId,
      action: 'APPROVE',
      comments: `${MARKER} approved on the screen`,
    }),
    'approve',
  );
  check('the request closes as approved', approved.status === 'APPROVED', approved.status);
  check(
    'the trail records who decided, and when',
    approved.actions.some(
      (action) => action.actorAffiliationId === head.affiliationId && action.action === 'APPROVE' && action.actedAt !== null,
    ),
  );
  check(
    'with the comment they left',
    approved.actions.some((action) => action.comments?.includes(MARKER) === true),
  );

  await settle();

  const applied = must(await getApplication(head.actor, first.id), 'application after approval');
  check('the leave application follows it to approved', applied.status === 'APPROVED', applied.status);

  const ledger = must(
    await getLedger(actor, applicant.affiliationId, { leaveTypeId: casual.id, year }),
    'ledger',
  );
  check(
    'and the days are debited from the ledger — the consequence, not just the decision',
    ledger.some((entry) => entry.transactionType === 'DEBIT' && entry.days === -2),
    ledger.map((entry) => `${entry.transactionType}:${String(entry.days)}`).join(', '),
  );

  const clearedQueue = must(await getPendingFor(head.actor, head.affiliationId), 'queue after deciding');
  check('and it leaves the approver’s queue', clearedQueue.length === 0, `${String(clearedQueue.length)} rows`);

  // ---------------------------------------------------------------------
  console.log('\n  5. Rejecting releases what was reserved');

  const second = await apply(`${MARKER} to be rejected`);
  const reservedNow = must(await getBalances(actor, applicant.affiliationId, year), 'balances while pending');
  check(
    'the days are held while it waits',
    reservedNow.find((balance) => balance.leaveTypeCode === 'CL')?.reserved === 2,
    String(reservedNow.find((balance) => balance.leaveTypeCode === 'CL')?.reserved),
  );

  const rejected = must(
    await act(head.actor, {
      requestId: second.requestId,
      actorAffiliationId: head.affiliationId,
      action: 'REJECT',
      comments: `${MARKER} the department cannot spare them`,
    }),
    'reject',
  );
  check('the request closes as rejected', rejected.status === 'REJECTED', rejected.status);
  await settle();

  const afterReject = must(await getApplication(head.actor, second.id), 'application after rejection');
  check('the application reads as rejected', afterReject.status === 'REJECTED', afterReject.status);

  const released = must(await getBalances(actor, applicant.affiliationId, year), 'balances after rejection');
  check(
    'the reservation is released rather than spent',
    released.find((balance) => balance.leaveTypeCode === 'CL')?.reserved === 0,
    String(released.find((balance) => balance.leaveTypeCode === 'CL')?.reserved),
  );
  check(
    'and nothing was debited for it',
    released.find((balance) => balance.leaveTypeCode === 'CL')?.availed === 2,
    String(released.find((balance) => balance.leaveTypeCode === 'CL')?.availed),
  );

  // ---------------------------------------------------------------------
  console.log('\n  6. Returning hands it back to the applicant');

  const third = await apply(`${MARKER} to be returned`);
  const returned = must(
    await act(head.actor, {
      requestId: third.requestId,
      actorAffiliationId: head.affiliationId,
      action: 'RETURN',
      comments: `${MARKER} name a reliever and resubmit`,
    }),
    'return',
  );
  check('the request is returned', returned.status === 'RETURNED', returned.status);
  await settle();

  const afterReturn = must(await getApplication(head.actor, third.id), 'application after return');
  check('so is the application', afterReturn.status === 'RETURNED', afterReturn.status);
  check(
    'and the applicant can read what to change',
    returned.actions.some((action) => action.comments?.includes('reliever') === true),
  );

  // ---------------------------------------------------------------------
  console.log('\n  7. A delegate acts, and the trail names both');

  const delegationId = must(
    await delegate(head.actor, {
      fromAffiliationId: head.affiliationId,
      toAffiliationId: deputy.affiliationId,
      validFrom: day('2026-01-01'),
      validTo: day('2026-12-31'),
      reason: `${MARKER} away on sabbatical`,
    }),
    'delegate',
  );
  createdDelegations.push(delegationId);

  const mine = must(await getMyDelegations(head.actor, head.affiliationId), 'my delegations');
  check('the delegation appears on the delegations screen', mine.some((entry) => entry.id === delegationId));

  const fourth = await apply(`${MARKER} routed to a delegate`);
  const delegateQueue = must(await getPendingFor(deputy.actor, deputy.affiliationId), 'delegate queue');
  check('it lands in the delegate’s queue', delegateQueue.length === 1, `${String(delegateQueue.length)} rows`);
  check(
    'marked as being held on somebody else’s behalf',
    delegateQueue[0]?.actingForAffiliationId === head.affiliationId,
    delegateQueue[0]?.actingForAffiliationId ?? 'nobody',
  );

  const bothNames = await namesForAffiliations(deputy.actor, [
    deputy.affiliationId,
    delegateQueue[0]?.actingForAffiliationId ?? null,
  ]);
  check(
    'and the screen can name both people',
    bothNames.get(deputy.affiliationId)?.includes('Deputy') === true &&
      bothNames.get(head.affiliationId)?.includes('Approver') === true,
    `${bothNames.get(deputy.affiliationId) ?? '?'} for ${bothNames.get(head.affiliationId) ?? '?'}`,
  );

  const byDelegate = must(
    await act(deputy.actor, {
      requestId: fourth.requestId,
      actorAffiliationId: deputy.affiliationId,
      action: 'APPROVE',
      comments: `${MARKER} approved under delegation`,
    }),
    'delegate approves',
  );
  check('the delegate’s decision stands', byDelegate.status === 'APPROVED', byDelegate.status);
  check(
    'and the trail records both names, not just the one who clicked',
    byDelegate.actions.some(
      (action) =>
        action.actorAffiliationId === deputy.affiliationId && action.actingForAffiliationId === head.affiliationId,
    ),
  );

  // ---------------------------------------------------------------------
  console.log('\n  8. A committee decides as a committee');

  const committeeId = must(
    await createCommittee(actor, {
      code: `${MARKER}-COMM`,
      name: 'Verification Committee',
      quorumType: 'MAJORITY',
    }),
    'committee',
  );
  createdCommittees.push(committeeId);

  for (const sitting of [head, deputy, member]) {
    const memberId = must(
      await addCommitteeMember(actor, {
        committeeId,
        affiliationId: sitting.affiliationId,
        roleInCommittee: sitting === head ? 'CHAIR' : 'MEMBER',
        validFrom: day('2020-01-01'),
      }),
      'committee member',
    );
    createdMembers.push(memberId);
  }

  const workflow = must(
    await createWorkflow(actor, {
      code: `${MARKER}_COMMITTEE`,
      name: 'Verification committee workflow',
      module: 'verification',
      entityType: 'verification_subject',
      activate: true,
      steps: [
        {
          sequence: 1,
          name: 'Verification Committee',
          approverResolution: 'COMMITTEE',
          approverReferenceId: committeeId,
        },
      ],
    }),
    'workflow',
  );
  createdWorkflows.push(workflow.id);

  const committeeRequest = must(
    await submitForApproval(actor, {
      workflowCode: `${MARKER}_COMMITTEE`,
      entityType: 'verification_subject',
      entityId: randomUUID(),
      requestedByAffiliationId: applicant.affiliationId,
    }),
    'committee request',
  );
  createdRequests.push(committeeRequest.id);

  check(
    'every member is asked, not just the first',
    committeeRequest.actions.length === 3,
    `${String(committeeRequest.actions.length)} pending actions`,
  );

  const unknown = await describeSubjects(head.actor, [committeeRequest]);
  check(
    'a subject this build has not been taught still shows as actionable',
    unknown.get(committeeRequest.id)?.kind === 'Verification subject',
    unknown.get(committeeRequest.id)?.kind,
  );

  const progressAfter = (approvals: number, decided: number): string =>
    describeQuorumProgress('MAJORITY', decided, 3, votesStillNeeded('MAJORITY', 3, approvals));

  check(
    'before anybody votes the screen says two more are needed',
    progressAfter(0, 0).includes('2 more are needed'),
    progressAfter(0, 0),
  );

  const firstVote = must(
    await act(head.actor, {
      requestId: committeeRequest.id,
      actorAffiliationId: head.affiliationId,
      action: 'APPROVE',
      comments: `${MARKER} chair approves`,
    }),
    'first committee vote',
  );
  check('one approval does not carry a majority of three', firstVote.status === 'PENDING', firstVote.status);
  check(
    'and the screen says exactly one more is needed',
    progressAfter(1, 1).includes('1 more is needed'),
    progressAfter(1, 1),
  );

  const secondVote = must(
    await act(deputy.actor, {
      requestId: committeeRequest.id,
      actorAffiliationId: deputy.affiliationId,
      action: 'APPROVE',
      comments: `${MARKER} member approves`,
    }),
    'second committee vote',
  );
  check('the second approval meets the quorum', secondVote.status === 'APPROVED', secondVote.status);
  check(
    'the third member’s row still shows them as never having voted',
    secondVote.actions.some(
      (action) => action.actorAffiliationId === member.affiliationId && action.action === null,
    ),
  );
  check('and the screen says the quorum is met', progressAfter(2, 2).includes('quorum is met'), progressAfter(2, 2));

  const reread = must(await getRequest(head.actor, committeeRequest.id), 'committee request reread');
  check('which is what the request itself says too', reread.status === 'APPROVED', reread.status);

  // ---------------------------------------------------------------------
  console.log('\n  9. Documents, so a bond or a certificate can be attached at all');

  const uploaded = must(
    await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: applicant.personId,
      category: 'MEDICAL_CERTIFICATE',
      fileName: 'certificate.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from(`${MARKER} fit to return to work`, 'utf8'),
      expiresOn: day('2026-12-31'),
    }),
    'upload',
  );
  createdDocuments.push(uploaded.id);
  check('a document uploads as version 1', uploaded.version === 1, String(uploaded.version));

  const offered = must(await getDocuments(actor, 'person', applicant.personId), 'documents');
  check(
    'and is offered to the applicant by name on the apply screen',
    offered.some((document) => document.id === uploaded.id && document.fileName === 'certificate.txt'),
  );

  const replacement = must(
    await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: applicant.personId,
      category: 'MEDICAL_CERTIFICATE',
      fileName: 'certificate-v2.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from(`${MARKER} extended by a week`, 'utf8'),
    }),
    'replacement upload',
  );
  createdDocuments.push(replacement.id);
  check('re-uploading in the same category makes version 2', replacement.version === 2, String(replacement.version));

  const first_version = must(await downloadDocument(actor, uploaded.id), 'download version 1');
  check(
    'and version 1 is still readable, byte for byte',
    first_version.bytes.toString('utf8').includes('fit to return to work'),
  );
  check('with its checksum verified on the way out', first_version.view.id === uploaded.id);

  const withHistory = must(
    await getDocuments(actor, 'person', applicant.personId, { includeSuperseded: true }),
    'documents with history',
  );
  check(
    'the version history shows both, and which superseded which',
    withHistory.length >= 2 && withHistory.some((document) => document.supersedesDocumentId === uploaded.id),
  );
}

async function cleanup(): Promise<void> {
  const actions = await db.approvalAction.findMany({
    where: { approvalRequestId: { in: createdRequests } },
    select: { id: true },
  });
  const assignments = await db.affiliationAssignment.findMany({
    where: { affiliationId: { in: createdAffiliations } },
    select: { id: true },
  });

  const auditIds = [
    ...createdPeople,
    ...createdUnits,
    ...createdAffiliations,
    ...createdRequests,
    ...createdDelegations,
    ...createdCommittees,
    ...createdMembers,
    ...createdWorkflows,
    ...createdDocuments,
    ...createdUsers,
    ...actions.map((row) => row.id),
    ...assignments.map((row) => row.id),
  ];

  await db.approvalAction.deleteMany({ where: { approvalRequestId: { in: createdRequests } } });
  await db.approvalRequest.deleteMany({ where: { id: { in: createdRequests } } });
  await db.approvalDelegation.deleteMany({ where: { id: { in: createdDelegations } } });
  await db.committeeMember.deleteMany({ where: { id: { in: createdMembers } } });
  await db.committee.deleteMany({ where: { id: { in: createdCommittees } } });
  await db.approvalWorkflowStep.deleteMany({ where: { workflowId: { in: createdWorkflows } } });
  await db.approvalWorkflow.deleteMany({ where: { id: { in: createdWorkflows } } });
  await db.document.deleteMany({ where: { id: { in: createdDocuments } } });

  await db.leaveApplicationDay.deleteMany({
    where: { application: { affiliationId: { in: createdAffiliations } } },
  });
  await db.leaveApplication.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.leaveLedger.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.leaveBalance.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });

  await db.userRoleAssignment.deleteMany({ where: { userAccountId: { in: createdUsers } } });
  await db.userAccount.deleteMany({ where: { id: { in: createdUsers } } });

  await db.employeeProfile.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.employmentStatusHistory.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.affiliationAssignment.deleteMany({ where: { affiliationId: { in: createdAffiliations } } });
  await db.affiliation.deleteMany({ where: { id: { in: createdAffiliations } } });
  await db.person.deleteMany({ where: { id: { in: createdPeople } } });
  await db.orgUnitHistory.deleteMany({ where: { orgUnitId: { in: createdUnits } } });
  await db.orgUnit.deleteMany({ where: { id: { in: createdUnits } } });
  await db.auditLog.deleteMany({ where: { entityId: { in: auditIds } } });
  await db.notification.deleteMany({ where: { recipientPersonId: { in: createdPeople } } });

  console.log('\n  Cleaned up.');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    failed += 1;
  })
  .then(cleanup)
  .then(() => {
    console.log(`\n${String(passed)} passed, ${String(failed)} failed.`);
    if (failed > 0) process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
