import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ActionForm } from '@/components/action-form';
import { Field, Select, TextArea, humanise } from '@/components/field';
import {
  describeAgeing,
  describeQuorumProgress,
  describeSubject,
  formatDay,
  namesForAffiliations,
} from '@/lib/approval-subjects';
import { isErr } from '@/lib/result';
import { getCurrentActor, getOwnAffiliationId } from '@/lib/session';
import { getApproverContext, type ApproverContext } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import {
  getCommittees,
  getRequest,
  getWorkflows,
  votesStillNeeded,
  type ApprovalRequestView,
  type ApprovalWorkflowView,
} from '@/modules/platform/approval/api';

import { ErrorPanel } from '../../error-panel';
import { exerciseDiscretionAction } from '../../leave/actions';
import { Section } from '../../section';
import { decideAction } from '../actions';

export const dynamic = 'force-dynamic';

/**
 * One request, its trail, and the decision.
 *
 * The engine's own record — which step, who was asked, who acted, on whose
 * behalf — sits alongside whatever the owning module can say about the subject.
 * For leave that is the applicant's balance, their last twelve months, and who
 * else in the department is already away that week: the things that actually
 * change an approver's answer, which is why the PRD puts them on this screen
 * rather than one click away.
 */
export default async function ApprovalRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const requestResult = await getRequest(actor.data, id);
  if (isErr(requestResult)) {
    if (requestResult.error.code === 'NOT_FOUND') notFound();
    return <ErrorPanel error={requestResult.error} />;
  }
  const request = requestResult.data;

  const [subject, workflowsResult, committeesResult, ownAffiliationId] = await Promise.all([
    describeSubject(actor.data, request),
    getWorkflows(actor.data),
    getCommittees(actor.data),
    getOwnAffiliationId(),
  ]);

  const workflow = isErr(workflowsResult)
    ? undefined
    : workflowsResult.data.find((candidate) => candidate.id === request.workflowId);
  const committees = isErr(committeesResult) ? [] : committeesResult.data;

  const names = await namesForAffiliations(actor.data, [
    request.requestedByAffiliationId,
    ...request.actions.map((action) => action.actorAffiliationId),
    ...request.actions.map((action) => action.actingForAffiliationId),
  ]);

  // What this person may do here, decided from the engine's own pending rows
  // rather than from a role: the queue was addressed to an affiliation.
  const mine = request.actions.find(
    (action) =>
      action.actorAffiliationId === ownAffiliationId &&
      action.action === null &&
      action.sequence === request.currentStepSequence,
  );
  const canDecide = request.status === 'PENDING' && mine !== undefined && actor.data.permissions.has(PERMISSIONS.APPROVAL_ACT);

  const currentStep = workflow?.steps.find((step) => step.sequence === request.currentStepSequence);
  const committee =
    currentStep?.approverResolution === 'COMMITTEE' && currentStep.approverReferenceId !== null
      ? committees.find((candidate) => candidate.id === currentStep.approverReferenceId)
      : undefined;

  const leaveContext =
    subject.entityType === 'leave_application' && actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL)
      ? await getApproverContext(actor.data, subject.entityId)
      : null;
  const approver = leaveContext === null || isErr(leaveContext) ? null : leaveContext.data;

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <Link href="/approvals" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My approvals
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{subject.title}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {subject.kind} · raised by {names.get(request.requestedByAffiliationId) ?? 'an employee'} ·{' '}
          {humanise(request.status)} · waiting {describeAgeing(request.createdAt)}
        </p>
      </div>

      {request.routingFallback && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-6 py-4 text-sm text-amber-900">
          <p className="font-medium">This request was routed by fallback.</p>
          <p className="mt-1">
            {request.routingNote ??
              'No approving authority was mapped for the applicant’s designation, so it came here rather than sitting unrouted.'}
          </p>
        </div>
      )}

      <Section title="What is being decided">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {subject.facts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-muted-foreground text-xs">{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
        {subject.href !== null && (
          <p className="mt-4 text-sm">
            <Link href={subject.href} className="underline underline-offset-4">
              Open the full record
            </Link>
          </p>
        )}
      </Section>

      {approver !== null && <LeaveApproverContext approver={approver} />}

      {committee !== undefined && (
        <Section
          title={`${committee.name} — quorum`}
          description="A committee step completes when its quorum rule is satisfied, not when the last member happens to look at it."
        >
          <p className="text-sm">
            {describeQuorumProgress(
              committee.quorumType,
              request.actions.filter(
                (action) => action.sequence === request.currentStepSequence && action.action !== null,
              ).length,
              committee.members.length,
              votesStillNeeded(
                committee.quorumType,
                committee.members.length,
                request.actions.filter(
                  (action) => action.sequence === request.currentStepSequence && action.action === 'APPROVE',
                ).length,
              ),
            )}
          </p>
          <ul className="mt-4 space-y-1.5 text-sm">
            {committee.members.map((member) => {
              const vote = request.actions.find(
                (action) =>
                  action.sequence === request.currentStepSequence &&
                  action.actorAffiliationId === member.affiliationId,
              );
              return (
                <li key={member.id} className="flex flex-wrap items-baseline gap-2">
                  <span>{names.get(member.affiliationId) ?? 'A member'}</span>
                  <span className="text-muted-foreground text-xs">{humanise(member.roleInCommittee)}</span>
                  <span className="ml-auto text-xs">
                    {vote?.action === null || vote === undefined ? (
                      <span className="text-muted-foreground">awaiting</span>
                    ) : (
                      <span className="font-medium">{humanise(vote.action)}</span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Trail request={request} workflow={workflow} names={names} />

      {canDecide ? (
        <Section
          title="Your decision"
          description={
            mine?.actingForAffiliationId === null || mine === undefined
              ? 'Recorded against this step, with your name and the time.'
              : `You are acting for ${names.get(mine.actingForAffiliationId ?? '') ?? 'a colleague'} under an active delegation. The trail will show both names.`
          }
        >
          <ActionForm action={decideAction} submitLabel="Record decision">
            <input type="hidden" name="requestId" value={request.id} />
            <Field label="Decision" htmlFor="decision-action">
              <Select id="decision-action" name="action" defaultValue="APPROVE" required>
                <option value="APPROVE">Approve</option>
                <option value="REJECT">Reject</option>
                <option value="RETURN">Return for amendment</option>
                {committee !== undefined && <option value="ABSTAIN">Abstain</option>}
              </Select>
            </Field>
            <Field
              label="Comments"
              htmlFor="decision-comments"
              hint="Required when returning — the applicant needs to know what to change."
            >
              <TextArea id="decision-comments" name="comments" placeholder="Anything the applicant or HR should know" />
            </Field>
          </ActionForm>
        </Section>
      ) : (
        <p className="text-muted-foreground text-sm">
          {request.status === 'PENDING'
            ? 'This request is not waiting on you at its current step.'
            : `Closed — ${humanise(request.status).toLowerCase()}.`}
        </p>
      )}

      {approver?.discretionAvailable === true && canDecide && (
        <Section
          title="Exercise discretion beyond the limit"
          description="ASM-08 — without this the days beyond the type’s maximum stretch are charged elsewhere. With it, all of them stay on the requested type. Record it before approving; either way it is on the record."
        >
          <ActionForm action={exerciseDiscretionAction} submitLabel="Exercise discretion">
            <input type="hidden" name="applicationId" value={subject.entityId} />
            <Field label="Why" htmlFor="discretion-reason">
              <TextArea
                id="discretion-reason"
                name="reason"
                required
                placeholder="The circumstances that justify going beyond the limit"
              />
            </Field>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}

/** The engine's record: every step, who was asked, and what they did. */
function Trail({
  request,
  workflow,
  names,
}: {
  request: ApprovalRequestView;
  workflow: ApprovalWorkflowView | undefined;
  names: ReadonlyMap<string, string>;
}) {
  const sequences = [
    ...new Set([
      ...(workflow?.steps.map((step) => step.sequence) ?? []),
      ...request.actions.map((action) => action.sequence),
    ]),
  ].sort((a, b) => a - b);

  return (
    <Section
      title="The trail"
      description="Every step of the route, including the ones still ahead. Nothing here is ever edited."
    >
      <ol className="space-y-4">
        {sequences.map((sequence) => {
          const steps = workflow?.steps.filter((step) => step.sequence === sequence) ?? [];
          const actions = request.actions.filter((action) => action.sequence === sequence);
          const state =
            sequence < request.currentStepSequence || request.status === 'APPROVED'
              ? 'done'
              : sequence === request.currentStepSequence
                ? 'current'
                : 'ahead';

          return (
            <li key={sequence} className="border-border flex gap-4 border-l-2 pl-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {steps.map((step) => step.name).join(' · ') || `Step ${String(sequence)}`}
                  <span className="text-muted-foreground ml-2 text-xs font-normal">
                    {state === 'current' ? 'in progress' : state === 'done' ? 'complete' : 'not yet reached'}
                  </span>
                </p>
                {steps.map((step) => (
                  <p key={step.id} className="text-muted-foreground text-xs">
                    {humanise(step.approverResolution)}
                    {step.slaHours !== null && ` · ${String(step.slaHours)}h service level`}
                    {step.isParallel && ' · parallel'}
                    {!step.allowsDelegation && ' · cannot be delegated'}
                  </p>
                ))}

                {actions.length === 0 ? (
                  <p className="text-muted-foreground mt-2 text-sm">Nobody has been asked yet.</p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {actions.map((action) => (
                      <li key={action.id}>
                        <span className="font-medium">{names.get(action.actorAffiliationId) ?? 'An approver'}</span>
                        {action.actingForAffiliationId !== null && (
                          <span className="text-muted-foreground">
                            {' '}
                            for {names.get(action.actingForAffiliationId) ?? 'a colleague'}
                          </span>
                        )}
                        {action.action === null ? (
                          <span className="text-muted-foreground"> — awaiting a decision</span>
                        ) : (
                          <>
                            {' — '}
                            <span>{humanise(action.action)}</span>
                            {action.actedAt !== null && (
                              <span className="text-muted-foreground"> on {formatDay(action.actedAt)}</span>
                            )}
                          </>
                        )}
                        {action.comments !== null && (
                          <p className="text-muted-foreground text-xs">“{action.comments}”</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

/** What business/leave can tell an approver that the engine cannot. */
function LeaveApproverContext({ approver }: { approver: ApproverContext }) {
  return (
    <>
      {approver.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-6 py-4 text-sm text-amber-900">
          <p className="font-medium">Worth knowing before deciding</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {approver.warnings.map((warning, index) => (
              <li key={index}>
                {warning.message} <span className="opacity-70">({warning.clause})</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Section title={`${approver.applicantName} — balance and recent leave`}>
        <ul className="space-y-1.5 text-sm">
          {approver.balances.map((balance) => (
            <li key={balance.code}>
              <span className="font-mono text-xs">{balance.code}</span> — {balance.available} available before this
              request
            </li>
          ))}
        </ul>

        <p className="text-muted-foreground mt-4 text-xs uppercase">Last twelve months</p>
        {approver.historyTwelveMonths.length === 0 ? (
          <p className="text-muted-foreground mt-1 text-sm">No other leave in the last year.</p>
        ) : (
          <ul className="mt-1 space-y-1.5 text-sm">
            {approver.historyTwelveMonths.map((entry) => (
              <li key={entry.id}>
                <span className="font-mono text-xs">{entry.leaveTypeCode}</span> · {formatDay(entry.fromDate)} to{' '}
                {formatDay(entry.toDate)} · {entry.workingDays} days · {humanise(entry.status)}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Who else is away"
        description="Across the same window, in the same department. This is the part that changes decisions."
      >
        {approver.othersAwayInWindow.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nobody else in the department is away then.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {approver.othersAwayInWindow.map((entry) => (
              <li key={`${entry.affiliationId}-${entry.fromDate.toISOString()}`}>
                {entry.name} — <span className="font-mono text-xs">{entry.leaveTypeCode}</span>,{' '}
                {formatDay(entry.fromDate)} to {formatDay(entry.toDate)}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
