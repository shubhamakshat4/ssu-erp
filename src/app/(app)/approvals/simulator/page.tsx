import Link from 'next/link';

import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { namesForAffiliations } from '@/lib/approval-subjects';
import { simulateRouteSchema } from '@/lib/contracts';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { searchAffiliations } from '@/modules/platform/affiliation/api';
import { getWorkflows, previewRoute } from '@/modules/platform/approval/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';

export const dynamic = 'force-dynamic';

/**
 * The route simulator.
 *
 * HR cannot read the routing code, and should not have to submit a real
 * sabbatical to find out where it goes. This asks the engine the same question
 * a submission asks — the simulator and the live router call one resolver over
 * one set of gathered facts, which is what makes "the simulator matches actual
 * routing" a property rather than a hope.
 *
 * Nothing here writes. It is a GET form on purpose, so a resolved route can be
 * linked to in an email when somebody disputes who approves for whom.
 */
export default async function RouteSimulatorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.APPROVAL_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold approval access.' }} />;
  }

  const [workflows, people] = await Promise.all([
    getWorkflows(actor.data),
    searchAffiliations(actor.data, { status: 'ACTIVE', pageSize: 300 }),
  ]);
  if (isErr(workflows)) return <ErrorPanel error={workflows.error} />;

  const affiliations = isErr(people) ? [] : people.data.data;
  const summaries = await getPersonSummaries(
    actor.data,
    affiliations.map((row) => row.personId),
  );
  const nameByPerson = isErr(summaries)
    ? new Map<string, string>()
    : new Map(summaries.data.map((person) => [person.id, person.displayName]));

  const parsed = simulateRouteSchema.safeParse(Object.fromEntries(asPairs(params)));
  const preview = parsed.success
    ? await previewRoute(
        actor.data,
        parsed.data.workflowCode,
        parsed.data.applicantAffiliationId,
        { externalAssignment: parsed.data.externalAssignment },
        parsed.data.asOf ?? new Date(),
      )
    : null;

  const approverNames =
    preview === null || isErr(preview)
      ? new Map<string, string>()
      : await namesForAffiliations(
          actor.data,
          preview.data.steps.flatMap((step) =>
            step.approvers.flatMap((approver) => [approver.affiliationId, approver.actingForAffiliationId]),
          ),
        );

  const selectedWorkflow = typeof params.workflowCode === 'string' ? params.workflowCode : '';
  const selectedApplicant = typeof params.applicantAffiliationId === 'string' ? params.applicantAffiliationId : '';

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link href="/approvals" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My approvals
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Route simulator</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Where a request would go, without submitting one. Same resolver as the live router, same answer.
        </p>
      </div>

      <form method="get" className="border-border grid gap-4 rounded-lg border p-6">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Workflow</span>
          <select
            name="workflowCode"
            defaultValue={selectedWorkflow}
            required
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Choose a workflow</option>
            {workflows.data
              .filter((workflow) => workflow.status === 'ACTIVE')
              .map((workflow) => (
                <option key={workflow.id} value={workflow.code}>
                  {workflow.name} ({workflow.code})
                </option>
              ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-sm font-medium">Applicant</span>
          <select
            name="applicantAffiliationId"
            defaultValue={selectedApplicant}
            required
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Choose an employee</option>
            {affiliations.map((row) => (
              <option key={row.id} value={row.id}>
                {nameByPerson.get(row.personId) ?? row.employeeNumber ?? row.id} — {humanise(row.cadre)}
              </option>
            ))}
          </select>
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-sm font-medium">As of</span>
            <input
              name="asOf"
              type="date"
              defaultValue={typeof params.asOf === 'string' ? params.asOf : ''}
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            />
            <span className="text-muted-foreground block text-xs">
              Routing reads the assignment in force on this date. A past date shows the old Dean.
            </span>
          </label>
          <label className="flex items-start gap-2 pt-7 text-sm">
            <input
              type="checkbox"
              name="externalAssignment"
              defaultChecked={params.externalAssignment === 'on'}
              className="mt-0.5"
            />
            <span>
              External assignment
              <span className="text-muted-foreground block text-xs">
                ASM-15 — a sabbatical with an outside fellowship takes a longer route.
              </span>
            </span>
          </label>
        </div>

        <div>
          <Button type="submit">Resolve the route</Button>
        </div>
      </form>

      {preview !== null && isErr(preview) && <ErrorPanel error={preview.error} />}

      {preview !== null && !isErr(preview) && (
        <Section
          title={`${preview.data.workflowCode}, version ${String(preview.data.workflowVersion)}`}
          description="Steps in order. A skipped step says which condition skipped it, so a route that looks short can be explained."
        >
          {preview.data.absenceCheckingInactive && (
            <p className="mb-4 rounded-md border border-amber-500/40 bg-amber-50 px-4 py-2 text-xs text-amber-900">
              Leave-aware absence checking is not registered in this process, so ASM-14 escalation past an absent
              approver is not being simulated.
            </p>
          )}

          <ol className="space-y-4">
            {preview.data.steps.map((step) => (
              <li key={step.sequence} className="border-border border-l-2 pl-4">
                <p className="text-sm font-medium">
                  {step.sequence}. {step.name}
                  {!step.applies && <span className="text-muted-foreground ml-2 text-xs font-normal">skipped</span>}
                </p>
                <p className="text-muted-foreground text-xs">{humanise(step.approverResolution)}</p>

                {!step.applies ? (
                  <p className="text-muted-foreground mt-1 text-sm">{step.skippedBecause}</p>
                ) : step.approvers.length === 0 ? (
                  <p className="text-destructive mt-1 text-sm">Nobody resolves for this step.</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-sm">
                    {step.approvers.map((approver) => (
                      <li key={approver.affiliationId}>
                        {approverNames.get(approver.affiliationId) ?? approver.affiliationId}
                        {approver.actingForAffiliationId !== null && (
                          <span className="text-muted-foreground">
                            {' '}
                            — acting for{' '}
                            {approverNames.get(approver.actingForAffiliationId) ?? approver.actingForAffiliationId}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {step.usedFallback && (
                  <p className="mt-1 text-xs text-amber-700">Fallback — {step.fallbackNote}</p>
                )}
              </li>
            ))}
          </ol>
        </Section>
      )}
    </div>
  );
}

/** Search params arrive as string | string[]; the schema wants flat strings. */
function asPairs(params: Record<string, string | string[] | undefined>): [string, string][] {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, Array.isArray(value) ? (value[0] ?? '') : (value ?? '')]);
}
