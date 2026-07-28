import Link from 'next/link';

import { humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS, ROLE_CODES } from '@/modules/platform/access/api';
import { getCommittees, getWorkflows } from '@/modules/platform/approval/api';
import { getDesignations } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';
import { saveWorkflowAction } from '../actions';

import { WorkflowDesigner, type WorkflowSeed } from './designer';

export const dynamic = 'force-dynamic';

/**
 * The workflow designer, and what is already configured.
 *
 * Reading comes before writing here on purpose: an administrator about to
 * change a route should first see the version in force, because saving writes
 * the *next* version rather than editing this one. Requests in flight keep the
 * route they were submitted under, which is the difference between changing a
 * policy and rewriting the record of one.
 */
export default async function WorkflowsPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.APPROVAL_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold approval access.' }} />;
  }

  const [workflowsResult, committeesResult, designationsResult] = await Promise.all([
    getWorkflows(actor.data),
    getCommittees(actor.data),
    getDesignations(actor.data, true),
  ]);
  if (isErr(workflowsResult)) return <ErrorPanel error={workflowsResult.error} />;

  const workflows = [...workflowsResult.data].sort(
    (a, b) => a.code.localeCompare(b.code) || b.version - a.version,
  );
  const committees = isErr(committeesResult) ? [] : committeesResult.data;
  const designations = isErr(designationsResult) ? [] : designationsResult.data;

  const referenceLabel = (resolution: string, referenceId: string | null): string | null => {
    if (referenceId === null) return null;
    if (resolution === 'COMMITTEE') return committees.find((row) => row.id === referenceId)?.name ?? referenceId;
    if (resolution === 'SPECIFIC_DESIGNATION') {
      return designations.find((row) => row.id === referenceId)?.name ?? referenceId;
    }
    return referenceId;
  };

  const seeds: WorkflowSeed[] = workflows
    .filter((workflow) => workflow.status === 'ACTIVE')
    .map((workflow) => ({
      code: workflow.code,
      name: workflow.name,
      module: workflow.module,
      entityType: workflow.entityType,
      steps: workflow.steps.map((step) => ({
        sequence: step.sequence,
        name: step.name,
        approverResolution: step.approverResolution,
        approverReferenceId: step.approverReferenceId,
        isParallel: step.isParallel,
        allowsDelegation: step.allowsDelegation,
        slaHours: step.slaHours,
        onReject: step.onReject,
        returnToSequence: step.returnToSequence,
        conditionExpression: step.conditionExpression as { field: string; op: string; value: unknown } | null,
      })),
    }));

  const canManage = actor.data.permissions.has(PERMISSIONS.APPROVAL_MANAGE);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link href="/approvals" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My approvals
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Approval workflows</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          What routes where. Check any change against the{' '}
          <Link href="/approvals/simulator" className="underline underline-offset-4">
            route simulator
          </Link>{' '}
          before activating it.
        </p>
      </div>

      {workflows.map((workflow) => (
        <Section
          key={workflow.id}
          title={`${workflow.name} — version ${String(workflow.version)}`}
          description={`${workflow.code} · ${workflow.module} · ${humanise(workflow.status)}`}
        >
          <ol className="space-y-3">
            {workflow.steps.map((step) => {
              const reference = referenceLabel(step.approverResolution, step.approverReferenceId);
              return (
                <li key={step.id} className="border-border border-l-2 pl-4 text-sm">
                  <p className="font-medium">
                    {step.sequence}. {step.name}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {humanise(step.approverResolution)}
                    {reference !== null && ` — ${reference}`}
                    {step.slaHours !== null && ` · ${String(step.slaHours)}h`}
                    {step.isParallel && ' · parallel'}
                    {!step.allowsDelegation && ' · no delegation'}
                    {step.onReject === 'RETURN_TO_STEP' &&
                      ` · a rejection returns to step ${String(step.returnToSequence ?? 1)}`}
                  </p>
                  {step.conditionExpression !== null && step.conditionExpression !== undefined && (
                    <p className="text-muted-foreground text-xs">
                      only when <code>{JSON.stringify(step.conditionExpression)}</code>
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </Section>
      ))}

      {canManage && (
        <Section
          title="Design a workflow"
          description="Saving writes the next version and retires the current one. Anything already in flight keeps the route it was submitted under."
        >
          <WorkflowDesigner
            action={saveWorkflowAction}
            designations={designations.map((row) => ({ id: row.id, label: `${row.code} — ${row.name}` }))}
            committees={committees.map((row) => ({ id: row.id, label: row.name }))}
            roles={[...ROLE_CODES]}
            seeds={seeds}
          />
        </Section>
      )}
    </div>
  );
}
