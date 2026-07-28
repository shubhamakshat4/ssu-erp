/**
 * What an approval request is *about*, in words an approver can act on.
 *
 * A composition root, like `jobs.ts` and `session.ts`. platform/approval is
 * deliberately ignorant of what it routes — a request carries an entity type,
 * an entity id and a bag of context, and that ignorance is exactly what lets
 * lifecycle, recruitment and performance reuse the engine unchanged. But an
 * approver opening their queue needs to read "Casual Leave, 12 to 14 August"
 * rather than a UUID, and resolving that means asking business/leave.
 *
 * Neither module can hold this knowledge without learning about the other, so
 * it lives here, outside the module tree, where `src/lib` may reach both
 * through their `api/` folders (CLAUDE.md §2.3).
 *
 * Teaching it a second approvable entity in a later release means adding a case
 * to `describeOne` and nothing else.
 */
import { formatDayRange, unknownSubject, type ApprovalSubject } from '@/lib/approval-format';
import { isErr } from '@/lib/result';
import { getApplication } from '@/modules/business/leave/api';
import type { Actor } from '@/modules/platform/access/api';
import { getAffiliation } from '@/modules/platform/affiliation/api';
import type { ApprovalRequestView } from '@/modules/platform/approval/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

export {
  describeAgeing,
  describeQuorumProgress,
  formatDay,
  formatDayRange,
  unknownSubject,
  type ApprovalSubject,
  type SubjectFact,
} from '@/lib/approval-format';

/** The entity type business/leave submits under. Matched, never imported. */
export const LEAVE_APPLICATION = 'leave_application';

async function describeOne(actor: Actor, request: ApprovalRequestView): Promise<ApprovalSubject> {
  if (request.entityType !== LEAVE_APPLICATION) {
    return unknownSubject(request.entityType, request.entityId);
  }

  const result = await getApplication(actor, request.entityId);
  if (isErr(result)) return unknownSubject(request.entityType, request.entityId);

  const application = result.data;
  const facts = [
    { label: 'Dates', value: formatDayRange(application.fromDate, application.toDate) },
    {
      label: 'Chargeable',
      value: `${String(application.workingDays)} of ${String(application.totalDays)} calendar days`,
    },
  ];
  if (application.reason !== null) facts.push({ label: 'Reason', value: application.reason });
  if (application.isEmergency) {
    facts.push({ label: 'Emergency', value: application.emergencyReason ?? 'Declared by the applicant' });
  }
  if (application.externalAssignment) {
    facts.push({
      label: 'External assignment',
      value: 'Routes through the High Power Committee (ASM-15)',
    });
  }

  return {
    entityType: request.entityType,
    entityId: request.entityId,
    kind: 'Leave application',
    title: `${application.leaveTypeName} — ${formatDayRange(application.fromDate, application.toDate)}`,
    facts,
    href: `/leave/${application.id}`,
  };
}

/** Subjects for a set of requests, keyed by request id. */
export async function describeSubjects(
  actor: Actor,
  requests: readonly ApprovalRequestView[],
): Promise<ReadonlyMap<string, ApprovalSubject>> {
  const described = new Map<string, ApprovalSubject>();
  for (const request of requests) {
    described.set(request.id, await describeOne(actor, request));
  }
  return described;
}

/** The subject of one request. */
export async function describeSubject(
  actor: Actor,
  request: ApprovalRequestView,
): Promise<ApprovalSubject> {
  return describeOne(actor, request);
}

/**
 * Names for affiliation ids, for every screen that shows a person.
 *
 * Two hops, because the split is the point: platform/affiliation owns the
 * employment, platform/identity owns the human being. A join across the two
 * would be a join across module tables (guardrail 2).
 */
export async function namesForAffiliations(
  actor: Actor,
  affiliationIds: readonly (string | null)[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(affiliationIds.filter((id): id is string => id !== null))];
  const personByAffiliation = new Map<string, string>();

  for (const id of ids) {
    const affiliation = await getAffiliation(actor, id);
    if (!isErr(affiliation)) personByAffiliation.set(id, affiliation.data.personId);
  }

  const summaries = await getPersonSummaries(actor, [...new Set(personByAffiliation.values())]);
  const nameByPerson = isErr(summaries)
    ? new Map<string, string>()
    : new Map(summaries.data.map((person) => [person.id, person.displayName]));

  const named = new Map<string, string>();
  for (const [affiliationId, personId] of personByAffiliation) {
    named.set(affiliationId, nameByPerson.get(personId) ?? 'Somebody');
  }
  return named;
}
