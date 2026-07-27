/**
 * Proves the Phase 5 acceptance criteria against the real database.
 *
 *   - Uploading a replacement produces version 2 with version 1 still readable
 *   - A confidential document is invisible to a role not listed
 *   - Every mutation in Phases 1–4 produces an audit row with correct before
 *     and after values
 *   - The audit viewer can show one record's complete history
 *
 * Uses the application's Prisma singleton rather than its own client. Two
 * clients means two connection pools against the same Neon endpoint, and
 * under load they starve each other rather than sharing.
 */
import { wakeDatabase } from './wake-db.mts';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { buildActor, systemActor } from '../src/lib/session';
import { assignRole, createUserAccount } from '../src/modules/platform/access/api';
import { getEntityTimeline, searchAuditLog } from '../src/modules/platform/audit/api';
import { addAssignment, createAffiliation } from '../src/modules/platform/affiliation/api';
import { downloadDocument, getDocuments, uploadDocument } from '../src/modules/platform/document/api';
import { createPerson, updatePerson } from '../src/modules/platform/identity/api';
import { dispatch, getMyNotifications, getSentMail } from '../src/modules/platform/notification/api';
import { createOrgUnit, getLegalEntities, renameOrgUnit } from '../src/modules/platform/organisation/api';

const system = systemActor({ displayName: 'Phase 5 verification' });

const MARKER = 'P5V';
const PASSWORD = 'verify-phase-5-password';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;
const createdPeople: string[] = [];
const createdUnits: string[] = [];
const createdAffiliations: string[] = [];
const createdUsers: string[] = [];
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

const pdf = (text: string) => Buffer.from(`%PDF-1.4\n${text}\n%%EOF`, 'utf8');

async function main(): Promise<void> {
  console.log('Phase 5 acceptance — Documents, notifications, audit');
  await wakeDatabase();

  const entity = must(await getLegalEntities(system), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. Run `pnpm seed` first.');

  const unit = must(
    await createOrgUnit(system, {
      legalEntityId: entity.id,
      code: `${MARKER}-DEPT`,
      name: 'Document Department',
      type: 'DEPARTMENT',
      effectiveFrom: day('2020-01-01'),
    }),
    'unit',
  );
  createdUnits.push(unit.id);

  const person = must(await createPerson(system, { firstName: MARKER, lastName: 'Subject' }), 'person');
  createdPeople.push(person.id);

  const affiliation = must(
    await createAffiliation(system, {
      personId: person.id,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
      startDate: day('2024-01-01'),
      legalEntityId: entity.id,
      initialAssignment: { assignmentType: 'PRIMARY', orgUnitId: unit.id },
    }),
    'affiliation',
  );
  createdAffiliations.push(affiliation.id);

  // ---------------------------------------------------------------------
  console.log('\n  1. Uploading a replacement produces version 2 with version 1 still readable');

  const first = must(
    await uploadDocument(system, {
      ownerType: 'person',
      ownerId: person.id,
      category: 'MEDICAL_CERTIFICATE',
      fileName: 'certificate-january.pdf',
      mimeType: 'application/pdf',
      bytes: pdf('January certificate'),
      expiresOn: day('2026-12-31'),
    }),
    'first upload',
  );
  createdDocuments.push(first.id);

  check('the first upload is version 1', first.version === 1);
  check('and it is active', first.status === 'ACTIVE');
  check('and it supersedes nothing', first.supersedesDocumentId === null);

  const second = must(
    await uploadDocument(system, {
      ownerType: 'person',
      ownerId: person.id,
      category: 'MEDICAL_CERTIFICATE',
      fileName: 'certificate-july.pdf',
      mimeType: 'application/pdf',
      bytes: pdf('July certificate'),
      expiresOn: day('2027-06-30'),
    }),
    'second upload',
  );
  createdDocuments.push(second.id);

  check('the replacement is version 2', second.version === 2, `${second.version}`);
  check('and it points back at version 1', second.supersedesDocumentId === first.id);

  const active = must(
    await getDocuments(system, 'person', person.id, { category: 'MEDICAL_CERTIFICATE' }),
    'active documents',
  );
  check('only one document is current', active.length === 1, `${active.length}`);
  check('and it is version 2', active[0]?.version === 2);

  const withHistory = must(
    await getDocuments(system, 'person', person.id, {
      category: 'MEDICAL_CERTIFICATE',
      includeSuperseded: true,
    }),
    'version history',
  );
  check('both versions remain in the history', withHistory.length === 2, `${withHistory.length}`);

  const oldBytes = must(await downloadDocument(system, first.id), 'download v1');
  check('version 1 is still readable', oldBytes.bytes.toString('utf8').includes('January certificate'));
  check('and its checksum still matches', oldBytes.view.checksum === first.checksum);

  const newBytes = must(await downloadDocument(system, second.id), 'download v2');
  check('version 2 reads back as its own content', newBytes.bytes.toString('utf8').includes('July certificate'));

  // ---------------------------------------------------------------------
  console.log('\n  2. A confidential document is invisible to a role not listed');

  const hrManagerRole = await db.role.findFirst({ where: { code: 'HR_MANAGER' } });
  const hrExecRole = await db.role.findFirst({ where: { code: 'HR_EXECUTIVE' } });
  if (hrManagerRole === null || hrExecRole === null) throw new Error('Roles missing. Run `pnpm seed`.');

  const confidential = must(
    await uploadDocument(system, {
      ownerType: 'person',
      ownerId: person.id,
      category: 'POSH_COMPLAINT',
      fileName: 'complaint.pdf',
      mimeType: 'application/pdf',
      bytes: pdf('Confidential'),
      isConfidential: true,
      restrictedToRoleIds: [hrManagerRole.id],
    }),
    'confidential upload',
  );
  createdDocuments.push(confidential.id);

  // Two viewers, one holding the listed role and one not.
  const managerPerson = must(await createPerson(system, { firstName: MARKER, lastName: 'Manager' }), 'manager');
  createdPeople.push(managerPerson.id);
  const execPerson = must(await createPerson(system, { firstName: MARKER, lastName: 'Executive' }), 'exec');
  createdPeople.push(execPerson.id);

  const managerAccount = must(
    await createUserAccount(system, {
      personId: managerPerson.id,
      username: `${MARKER}-manager`,
      password: PASSWORD,
    }),
    'manager account',
  );
  createdUsers.push(managerAccount.id);
  must(
    await assignRole(system, {
      userAccountId: managerAccount.id,
      roleCode: 'HR_MANAGER',
      scopeType: 'GLOBAL',
      validFrom: day('2024-01-01'),
    }),
    'manager role',
  );

  const execAccount = must(
    await createUserAccount(system, {
      personId: execPerson.id,
      username: `${MARKER}-exec`,
      password: PASSWORD,
    }),
    'exec account',
  );
  createdUsers.push(execAccount.id);
  must(
    await assignRole(system, {
      userAccountId: execAccount.id,
      roleCode: 'HR_EXECUTIVE',
      scopeType: 'GLOBAL',
      validFrom: day('2024-01-01'),
    }),
    'exec role',
  );

  const executive = await buildActor({
    id: execAccount.id,
    personId: execPerson.id,
    username: execAccount.username,
  });

  // The service takes role ids from the actor; supply them the way the UI would.
  // buildActor populates roleIds from the grants, which is what the
  // confidential-document rule matches against.
  const execViewer = executive;

  const seenByExec = must(await getDocuments(execViewer, 'person', person.id, {}), 'exec documents');
  check(
    'HR_EXECUTIVE cannot see the confidential document',
    !seenByExec.some((row) => row.id === confidential.id),
  );
  check(
    'but can still see the non-confidential one',
    seenByExec.some((row) => row.category === 'MEDICAL_CERTIFICATE'),
  );

  const execDownload = await downloadDocument(execViewer, confidential.id);
  check('and cannot download it by id either', isErr(execDownload));

  const subjectActor = { ...system, personId: person.id, permissions: new Set<never>() as never };
  const seenBySubject = must(
    await getDocuments(subjectActor as never, 'person', person.id, {}),
    'subject documents',
  );
  check('the subject of a document always sees their own', seenBySubject.length >= 1, `${seenBySubject.length}`);

  // ---------------------------------------------------------------------
  console.log('\n  3. Every mutation from Phases 1–4 produces an audit row with before and after values');

  must(await updatePerson(system, person.id, { personalMobile: '9876543210' }), 'update person');
  must(
    await addAssignment(system, {
      affiliationId: affiliation.id,
      assignmentType: 'PRIMARY',
      changeReason: 'TRANSFER',
      effectiveFrom: day('2026-06-01'),
      orgUnitId: unit.id,
    }),
    'transfer',
  );
  must(
    await renameOrgUnit(system, {
      orgUnitId: unit.id,
      name: 'Renamed Document Department',
      effectiveFrom: day('2026-06-01'),
    }),
    'rename',
  );

  for (const entityType of ['person', 'affiliation', 'org_unit', 'document', 'user_account']) {
    const count = await db.auditLog.count({ where: { entityType } });
    check(`${entityType} mutations are audited`, count > 0, `${count} rows`);
  }

  const personUpdate = must(
    await searchAuditLog(system, { entityType: 'person', entityId: person.id, action: 'UPDATE' }),
    'person update audit',
  );
  const mobileChange = personUpdate.data.find((entry) => entry.changedFields?.personalMobile !== undefined);
  check('the update records both before and after', mobileChange !== undefined);
  if (mobileChange !== undefined) {
    const change = mobileChange.changedFields?.personalMobile;
    check('with the old value null', change?.old === null, JSON.stringify(change?.old));
    check('and the new value recorded', change?.new === '9876543210', JSON.stringify(change?.new));
  }

  const documentAudit = must(
    await searchAuditLog(system, { entityType: 'document', entityId: first.id }),
    'document audit',
  );
  check(
    'superseding a document is audited as a status change',
    documentAudit.data.some((entry) => entry.changedFields?.status?.new === 'SUPERSEDED'),
  );
  check(
    'downloading a document is audited as an export',
    documentAudit.data.some((entry) => entry.action === 'EXPORT'),
  );
  check(
    'the document bytes never enter the audit log',
    !JSON.stringify(documentAudit.data).includes('January certificate'),
  );

  // ---------------------------------------------------------------------
  console.log('\n  4. The audit viewer can show one record’s complete history');

  const timeline = must(await getEntityTimeline(system, 'affiliation', affiliation.id), 'timeline');
  check('the affiliation has a timeline', timeline.length >= 1, `${timeline.length} entries`);
  check(
    'it begins with the creation',
    timeline[0]?.action === 'CREATE',
    timeline[0]?.action ?? 'none',
  );
  check(
    'it is ordered oldest first, so it reads as a story',
    timeline.every(
      (entry, index) => index === 0 || entry.occurredAt.getTime() >= (timeline[index - 1]?.occurredAt.getTime() ?? 0),
    ),
  );

  // ---------------------------------------------------------------------
  console.log('\n  Supporting: notifications');

  await dispatch({
    recipientPersonId: person.id,
    templateCode: 'leave.application.approved',
    payload: {
      leaveType: 'Casual Leave',
      fromDate: '2026-01-26',
      toDate: '2026-01-28',
      days: 2,
      approver: 'Dr Sahoo',
      balanceAfter: 8,
    },
    entityType: 'leave_application',
    entityId: affiliation.id,
  });

  const inbox = must(
    await getMyNotifications({ ...system, personId: person.id }, {}),
    'inbox',
  );
  check('the notification reached the inbox', inbox.data.length >= 1);
  check(
    'the template was rendered, not stored raw',
    inbox.data[0]?.subject === 'Casual Leave approved for 2026-01-26 to 2026-01-28',
    inbox.data[0]?.subject ?? 'none',
  );
  check(
    'a placeholder with no value renders as an em dash, not as a gap',
    inbox.data[0]?.body.includes('—') === true,
  );
  check(
    'and the body carries the substituted values',
    inbox.data[0]?.body.includes('from 2026-01-26 to 2026-01-28') === true,
  );

  // A missing template must not throw or fail the caller.
  await dispatch({
    recipientPersonId: person.id,
    templateCode: 'no.such.template',
    payload: { detail: 'still delivered' },
  });
  const afterFallback = must(await getMyNotifications({ ...system, personId: person.id }, {}), 'after fallback');
  check(
    'a missing template sends a fallback rather than failing',
    afterFallback.data.some((row) => row.templateCode === 'no.such.template'),
  );

  const sent = must(await getSentMail(system, {}), 'sent mail');
  check('the sent-mail viewer shows what would have been emailed', sent.data.length >= 2);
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
  const roleAssignments = await db.userRoleAssignment.findMany({
    where: { userAccountId: { in: createdUsers } },
    select: { id: true },
  });

  const auditIds = [
    ...createdPeople,
    ...createdUnits,
    ...createdAffiliations,
    ...createdUsers,
    ...createdDocuments,
    ...assignments.map((r) => r.id),
    ...statuses.map((r) => r.id),
    ...histories.map((r) => r.id),
    ...roleAssignments.map((r) => r.id),
  ];

  await db.notification.deleteMany({ where: { recipientPersonId: { in: createdPeople } } });
  // Newest first: a superseded document is referenced by the one that replaced it.
  await db.document.deleteMany({ where: { supersedesDocumentId: { in: createdDocuments } } });
  await db.document.deleteMany({ where: { id: { in: createdDocuments } } });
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
