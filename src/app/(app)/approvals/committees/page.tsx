import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { Field, Select, TextInput, humanise } from '@/components/field';
import { formatDay, namesForAffiliations } from '@/lib/approval-subjects';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { searchAffiliations } from '@/modules/platform/affiliation/api';
import { COMMITTEE_ROLES, QUORUM_TYPES, getCommittees } from '@/modules/platform/approval/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../../error-panel';
import { Disclosure, Section } from '../../section';
import { addCommitteeMemberAction, createCommitteeAction } from '../actions';

export const dynamic = 'force-dynamic';

const QUORUM_MEANING: Record<string, string> = {
  ANY: 'One approval settles it.',
  MAJORITY: 'More than half the members must approve.',
  ALL: 'Every member must approve; one rejection ends it.',
  CHAIR_ONLY: 'Only the chair’s decision counts.',
};

/**
 * Committees and their membership.
 *
 * The High Power Committee approves sabbatical and study leave, and a committee
 * step behaves unlike every other: one pending action per member, completing on
 * a quorum rule rather than on the last person to look at it. Membership is
 * dated, so a decision the committee took in 2026 stays explicable after half
 * of it has moved on.
 */
export default async function CommitteesPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.APPROVAL_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold approval access.' }} />;
  }

  const [committeesResult, people] = await Promise.all([
    getCommittees(actor.data),
    searchAffiliations(actor.data, { status: 'ACTIVE', pageSize: 300 }),
  ]);
  if (isErr(committeesResult)) return <ErrorPanel error={committeesResult.error} />;

  const committees = committeesResult.data;
  const affiliations = isErr(people) ? [] : people.data.data;
  const summaries = await getPersonSummaries(
    actor.data,
    affiliations.map((row) => row.personId),
  );
  const nameByPerson = isErr(summaries)
    ? new Map<string, string>()
    : new Map(summaries.data.map((person) => [person.id, person.displayName]));

  const memberNames = await namesForAffiliations(
    actor.data,
    committees.flatMap((committee) => committee.members.map((member) => member.affiliationId)),
  );

  const canManage = actor.data.permissions.has(PERMISSIONS.APPROVAL_MANAGE);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link href="/approvals" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My approvals
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Committees</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Who sits on each, and what counts as a decision.
        </p>
      </div>

      {committees.length === 0 ? (
        <p className="text-muted-foreground text-sm">No committees are configured.</p>
      ) : (
        committees.map((committee) => (
          <Section
            key={committee.id}
            title={`${committee.name} (${committee.code})`}
            description={QUORUM_MEANING[committee.quorumType] ?? humanise(committee.quorumType)}
          >
            {committee.members.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No members. A step routed here would resolve to nobody, so add them before it is used.
              </p>
            ) : (
              <ul className="divide-border divide-y">
                {committee.members.map((member) => (
                  <li key={member.id} className="flex flex-wrap items-baseline gap-x-3 py-2 text-sm">
                    <span className="font-medium">{memberNames.get(member.affiliationId) ?? 'A member'}</span>
                    <span className="text-muted-foreground text-xs">{humanise(member.roleInCommittee)}</span>
                    <span className="text-muted-foreground ml-auto text-xs">
                      from {formatDay(member.validFrom)}
                      {member.validTo === null ? '' : ` to ${formatDay(member.validTo)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {canManage && (
              <div className="mt-4">
                <Disclosure summary="Add a member">
                  <ActionForm action={addCommitteeMemberAction} submitLabel="Add member">
                    <input type="hidden" name="committeeId" value={committee.id} />
                    <Field label="Member" htmlFor={`member-${committee.id}`}>
                      <Select id={`member-${committee.id}`} name="affiliationId" required defaultValue="">
                        <option value="" disabled>
                          Choose an employee
                        </option>
                        {affiliations.map((row) => (
                          <option key={row.id} value={row.id}>
                            {nameByPerson.get(row.personId) ?? row.employeeNumber ?? row.id}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label="Role" htmlFor={`role-${committee.id}`}>
                        <Select id={`role-${committee.id}`} name="roleInCommittee" defaultValue="MEMBER">
                          {COMMITTEE_ROLES.map((role) => (
                            <option key={role} value={role}>
                              {humanise(role)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="From" htmlFor={`from-${committee.id}`}>
                        <TextInput id={`from-${committee.id}`} name="validFrom" type="date" required defaultValue={today} />
                      </Field>
                      <Field label="Until" htmlFor={`to-${committee.id}`} hint="Blank for ongoing.">
                        <TextInput id={`to-${committee.id}`} name="validTo" type="date" />
                      </Field>
                    </div>
                  </ActionForm>
                </Disclosure>
              </div>
            )}
          </Section>
        ))
      )}

      {canManage && (
        <Section
          title="Create a committee"
          description="The quorum rule is the whole of its behaviour, and it cannot be changed by editing a step later."
        >
          <ActionForm action={createCommitteeAction} submitLabel="Create committee">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Code" htmlFor="committee-code" hint="Short, stable, uppercase. Steps route by it.">
                <TextInput id="committee-code" name="code" required placeholder="HPC" />
              </Field>
              <Field label="Name" htmlFor="committee-name">
                <TextInput id="committee-name" name="name" required placeholder="High Power Committee" />
              </Field>
            </div>
            <Field label="Quorum" htmlFor="committee-quorum">
              <Select id="committee-quorum" name="quorumType" defaultValue="MAJORITY">
                {QUORUM_TYPES.map((quorum) => (
                  <option key={quorum} value={quorum}>
                    {humanise(quorum)} — {QUORUM_MEANING[quorum] ?? ''}
                  </option>
                ))}
              </Select>
            </Field>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}
