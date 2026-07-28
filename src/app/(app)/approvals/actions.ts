'use server';

/**
 * Server actions for approvals. Thin (CLAUDE.md guardrail 10): parse, resolve
 * the actor, delegate to a use case, revalidate.
 *
 * Every decision here goes through `act`, which is the only thing that may
 * record one. It re-checks that the request is still waiting on this person at
 * this step, so a queue left open in a browser tab overnight cannot approve
 * something a colleague already handled.
 */
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';

import type { FormState } from '@/components/action-form';
import {
  addCommitteeMemberSchema,
  createCommitteeSchema,
  createWorkflowSchema,
  decideSchema,
  delegateSchema,
  revokeDelegationSchema,
} from '@/lib/contracts';
import { ERROR_CODES, isErr, type AppErrorDetail } from '@/lib/result';
import { getCurrentActor, getOwnAffiliationId } from '@/lib/session';
import type { Actor } from '@/modules/platform/access/api';
import {
  act,
  addCommitteeMember,
  createCommittee,
  createWorkflow,
  delegate,
  revokeDelegation,
} from '@/modules/platform/approval/api';

function detailsFrom(error: z.ZodError): AppErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || undefined,
    message: issue.message,
  }));
}

type Parsed<T> = { ok: true; actor: Actor; data: T } | { ok: false; state: FormState };

async function parse<S extends z.ZodType>(schema: S, formData: FormData): Promise<Parsed<z.output<S>>> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { ok: false, state: { status: 'error', error: actor.error } };

  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return {
      ok: false,
      state: {
        status: 'error',
        error: {
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Some details need correcting.',
          details: detailsFrom(parsed.error),
        },
      },
    };
  }

  return { ok: true, actor: actor.data, data: parsed.data };
}

function failed(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

const OUTCOME_WORDING: Record<string, string> = {
  APPROVED: 'Approved. The module that raised it has been told.',
  REJECTED: 'Rejected. The applicant keeps their balance and can see why.',
  RETURNED: 'Returned to the applicant with your comment.',
  PENDING: 'Recorded. The request is still waiting on others at this step.',
};

/**
 * Approve, reject or return one request.
 *
 * An approver acts as an *affiliation*, not as a user account: the queue was
 * addressed to a job, and a person holding two of them must act as the one the
 * request reached.
 */
export async function decideAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(decideSchema, formData);
  if (!parsed.ok) return parsed.state;

  const affiliationId = await getOwnAffiliationId();
  if (affiliationId === null) {
    return failed('Your account is not linked to an active affiliation, so it cannot hold approvals.');
  }

  const result = await act(parsed.actor, {
    requestId: parsed.data.requestId,
    actorAffiliationId: affiliationId,
    action: parsed.data.action,
    comments: parsed.data.comments,
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/approvals');
  revalidatePath(`/approvals/${parsed.data.requestId}`);
  revalidatePath('/leave');
  revalidatePath('/leave/desk');
  revalidatePath('/leave/balance');
  if (result.data.entityType === 'leave_application') {
    revalidatePath(`/leave/${result.data.entityId}`);
  }

  return {
    status: 'success',
    message: OUTCOME_WORDING[result.data.status] ?? `Recorded. The request is now ${result.data.status.toLowerCase()}.`,
  };
}

// ---------------------------------------------------------------------------
// Delegation
// ---------------------------------------------------------------------------

export async function delegateAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(delegateSchema, formData);
  if (!parsed.ok) return parsed.state;

  const affiliationId = await getOwnAffiliationId();
  if (affiliationId === null) {
    return failed('Your account is not linked to an active affiliation, so it has nothing to delegate.');
  }

  const result = await delegate(parsed.actor, {
    fromAffiliationId: affiliationId,
    toAffiliationId: parsed.data.toAffiliationId,
    workflowId: parsed.data.workflowId,
    validFrom: parsed.data.validFrom,
    validTo: parsed.data.validTo,
    reason: parsed.data.reason,
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/approvals/delegations');
  revalidatePath('/approvals');
  return {
    status: 'success',
    message:
      'Delegated. Requests routed to you within those dates now reach your delegate, and the trail records both names.',
  };
}

/**
 * Ends a delegation early.
 *
 * A one-click action, so it takes the plain FormData signature the access
 * screen's revoke already uses. Soft-deleted rather than removed: a decision a
 * delegate took last month must still be explicable next year.
 */
export async function revokeDelegationAction(formData: FormData): Promise<void> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return;

  const parsed = revokeDelegationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return;

  await revokeDelegation(actor.data, parsed.data.delegationId);
  revalidatePath('/approvals/delegations');
  revalidatePath('/approvals');
}

// ---------------------------------------------------------------------------
// Committees
// ---------------------------------------------------------------------------

export async function createCommitteeAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createCommitteeSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createCommittee(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/approvals/committees');
  return { status: 'success', message: `${parsed.data.name} created. Add its members before routing to it.` };
}

export async function addCommitteeMemberAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(addCommitteeMemberSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await addCommitteeMember(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/approvals/committees');
  return {
    status: 'success',
    message: 'Added. Membership is dated, so a committee’s history stays answerable after somebody leaves it.',
  };
}

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

/**
 * Saves a workflow as a new version.
 *
 * Never an edit in place: requests already in flight keep the route they were
 * submitted under, which is the difference between changing a policy and
 * rewriting history.
 */
export async function saveWorkflowAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createWorkflowSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createWorkflow(parsed.actor, {
    code: parsed.data.code,
    name: parsed.data.name,
    module: parsed.data.module,
    entityType: parsed.data.entityType,
    activate: parsed.data.activate,
    steps: parsed.data.steps.map((step) => ({
      sequence: step.sequence,
      name: step.name,
      approverResolution: step.approverResolution,
      approverReferenceId: step.approverReferenceId,
      isParallel: step.isParallel,
      allowsDelegation: step.allowsDelegation,
      slaHours: step.slaHours,
      onReject: step.onReject,
      returnToSequence: step.returnToSequence,
      conditionExpression: step.conditionExpression,
    })),
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/approvals/workflows');
  revalidatePath('/approvals/simulator');
  return {
    status: 'success',
    message: parsed.data.activate
      ? `Saved as version ${String(result.data.version)} and made active. Requests in flight keep the version they were submitted under.`
      : `Saved as version ${String(result.data.version)}, in draft. Activate it when the route simulator agrees with you.`,
  };
}
