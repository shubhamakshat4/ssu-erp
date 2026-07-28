import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { Field, Select, TextInput, humanise } from '@/components/field';
import { formatDay, namesForAffiliations } from '@/lib/approval-subjects';
import { isErr } from '@/lib/result';
import { getCurrentActor, getOwnAffiliationId } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { searchAffiliations } from '@/modules/platform/affiliation/api';
import { getMyDelegations, getWorkflows } from '@/modules/platform/approval/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';
import { delegateAction, revokeDelegationAction } from '../actions';

export const dynamic = 'force-dynamic';

const iso = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * My delegations.
 *
 * A Dean going on leave without one is the failure this prevents: their queue
 * sits untouched, the applicants wait, and nothing anywhere says why. Routing
 * honours a delegation at the moment it resolves each step, so setting one up
 * moves requests that arrive from now on — the ones already sitting in a queue
 * stay where they are, which is why the dates matter more than the timing of
 * the click.
 */
export default async function DelegationsPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.APPROVAL_DELEGATE)) {
    return (
      <ErrorPanel
        error={{
          code: 'PERMISSION_DENIED',
          message: 'Delegation is for people who hold approvals.',
        }}
      />
    );
  }

  const affiliationId = await getOwnAffiliationId();
  if (affiliationId === null) {
    return <ErrorPanel error={{ code: 'NOT_FOUND', message: 'Your account has no active affiliation.' }} />;
  }

  const [delegations, workflows, colleagues] = await Promise.all([
    getMyDelegations(actor.data, affiliationId),
    getWorkflows(actor.data),
    searchAffiliations(actor.data, { status: 'ACTIVE', pageSize: 300 }),
  ]);
  if (isErr(delegations)) return <ErrorPanel error={delegations.error} />;

  const candidates = (isErr(colleagues) ? [] : colleagues.data.data).filter((row) => row.id !== affiliationId);
  const summaries = await getPersonSummaries(
    actor.data,
    candidates.map((row) => row.personId),
  );
  const nameByPerson = isErr(summaries)
    ? new Map<string, string>()
    : new Map(summaries.data.map((person) => [person.id, person.displayName]));

  const delegateNames = await namesForAffiliations(
    actor.data,
    delegations.data.map((row) => row.toAffiliationId),
  );
  const workflowById = new Map(
    (isErr(workflows) ? [] : workflows.data).map((workflow) => [workflow.id, workflow]),
  );
  const today = new Date();

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link href="/approvals" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My approvals
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">My delegations</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Who may decide in your place, and for how long. Every decision a delegate takes records both names.
        </p>
      </div>

      <Section title="Current and past">
        {delegations.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">You have never delegated your approvals.</p>
        ) : (
          <ul className="divide-border divide-y">
            {delegations.data.map((row) => {
              const live =
                row.validFrom.getTime() <= today.getTime() &&
                (row.validTo === null || row.validTo.getTime() >= today.getTime());
              return (
                <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3 text-sm">
                  <span className="font-medium">{delegateNames.get(row.toAffiliationId) ?? 'A colleague'}</span>
                  <span className="text-muted-foreground text-xs">
                    {formatDay(row.validFrom)} to {row.validTo === null ? 'further notice' : formatDay(row.validTo)}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {row.workflowId === null
                      ? 'every workflow'
                      : (workflowById.get(row.workflowId)?.name ?? 'one workflow')}
                  </span>
                  {row.reason !== null && <span className="text-muted-foreground text-xs">“{row.reason}”</span>}
                  <span className={`ml-auto text-xs ${live ? 'font-medium text-green-700' : 'text-muted-foreground'}`}>
                    {live ? 'active' : 'not in effect'}
                  </span>
                  {live && (
                    <form action={revokeDelegationAction}>
                      <input type="hidden" name="delegationId" value={row.id} />
                      <button type="submit" className="text-destructive text-xs underline-offset-4 hover:underline">
                        Revoke
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        title="Delegate to somebody"
        description="Leave the workflow blank to delegate everything. Naming one is how a Dean hands over sabbaticals without handing over casual leave."
      >
        <ActionForm action={delegateAction} submitLabel="Delegate">
          <Field label="Delegate to" htmlFor="delegate-to">
            <Select id="delegate-to" name="toAffiliationId" required defaultValue="">
              <option value="" disabled>
                Choose a colleague
              </option>
              {candidates.map((row) => (
                <option key={row.id} value={row.id}>
                  {nameByPerson.get(row.personId) ?? row.employeeNumber ?? row.id} — {humanise(row.cadre)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="From" htmlFor="delegate-from">
              <TextInput id="delegate-from" name="validFrom" type="date" required defaultValue={iso(today)} />
            </Field>
            <Field label="Until" htmlFor="delegate-to-date" hint="Leave blank for no end date.">
              <TextInput id="delegate-to-date" name="validTo" type="date" />
            </Field>
          </div>
          <Field label="Workflow" htmlFor="delegate-workflow" hint="Blank delegates every workflow.">
            <Select id="delegate-workflow" name="workflowId" defaultValue="">
              <option value="">Every workflow</option>
              {(isErr(workflows) ? [] : workflows.data)
                .filter((workflow) => workflow.status === 'ACTIVE')
                .map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>
                    {workflow.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Reason" htmlFor="delegate-reason">
            <TextInput id="delegate-reason" name="reason" placeholder="On sabbatical, on leave, travelling" />
          </Field>
        </ActionForm>
      </Section>
    </div>
  );
}
