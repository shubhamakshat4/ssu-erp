import { toCalendarDay } from '@/lib/effective-dating';
import { events } from '@/lib/events';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import { PERMISSIONS, getPersonIdsWithRole, requirePermission, type Actor } from '@/modules/platform/access/api';
import {
  getActiveAffiliationIdsForPeople,
  getAffiliation,
  getAffiliationsHoldingDesignation,
  resolveAssignmentAsOf,
} from '@/modules/platform/affiliation/api';
import { unavailableOn } from '@/modules/platform/approval/domain/availability';
import {
  evaluateQuorum,
  resolveStepApprovers,
  stepApplies,
  validateWorkflowSteps,
  votesStillNeeded,
  type ApprovalActionType,
  type CommitteeRole,
  type QuorumType,
  type ResolvedApprover,
  type RoutingFacts,
  type StepDefinition,
} from '@/modules/platform/approval/domain/routing';
import {
  findActiveWorkflow,
  findAllPending,
  findCommittee,
  findPendingAction,
  findPendingFor,
  findRequest,
  findRequestsFor,
  insertActions,
  insertCommittee,
  insertCommitteeMember,
  insertDelegation,
  insertRequest,
  insertSteps,
  insertWorkflow,
  listActionsAtSequence,
  listCommitteeMembers,
  listCommittees,
  listDelegationsFrom,
  listLiveDelegations,
  listWorkflows,
  recordActionTaken,
  setWorkflowStatus,
  softDeleteDelegation,
  updateRequest,
} from '@/modules/platform/approval/infrastructure/approval.repository';
import { fieldsOnCreate, recordAudit, type AuditEntry } from '@/modules/platform/audit/api';
import { getAncestorUnitIds, getDesignation, getUnitHead } from '@/modules/platform/organisation/api';

const ENTITY_REQUEST = 'approval_request';
const ENTITY_ACTION = 'approval_action';
const ENTITY_WORKFLOW = 'approval_workflow';
const ENTITY_DELEGATION = 'approval_delegation';
const ENTITY_COMMITTEE = 'committee';

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export interface ApprovalStepView {
  readonly id: string;
  readonly sequence: number;
  readonly name: string;
  readonly approverResolution: string;
  readonly approverReferenceId: string | null;
  readonly isParallel: boolean;
  readonly allowsDelegation: boolean;
  readonly slaHours: number | null;
  readonly onReject: 'TERMINATE' | 'RETURN_TO_STEP';
  readonly returnToSequence: number | null;
  readonly conditionExpression: unknown;
}

export interface ApprovalWorkflowView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly module: string;
  readonly entityType: string;
  readonly version: number;
  readonly status: 'DRAFT' | 'ACTIVE' | 'RETIRED';
  readonly steps: readonly ApprovalStepView[];
}

export interface ApprovalActionView {
  readonly id: string;
  readonly sequence: number;
  readonly stepId: string;
  readonly actorAffiliationId: string;
  readonly actingForAffiliationId: string | null;
  readonly action: ApprovalActionType | null;
  readonly comments: string | null;
  readonly actedAt: Date | null;
  readonly createdAt: Date;
}

export interface ApprovalRequestView {
  readonly id: string;
  readonly workflowId: string;
  readonly workflowCode: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly requestedByAffiliationId: string;
  readonly status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'WITHDRAWN' | 'CANCELLED';
  readonly currentStepSequence: number;
  readonly context: Record<string, unknown>;
  readonly routingFallback: boolean;
  readonly routingNote: string | null;
  readonly createdAt: Date;
  readonly completedAt: Date | null;
  readonly actions: readonly ApprovalActionView[];
}

/** One step of a simulated route, for the route simulator. */
export interface RoutePreviewStep {
  readonly sequence: number;
  readonly name: string;
  readonly approverResolution: string;
  readonly applies: boolean;
  readonly skippedBecause: string | null;
  readonly approvers: readonly ResolvedApprover[];
  readonly usedFallback: boolean;
  readonly fallbackNote: string | null;
}

export interface RoutePreview {
  readonly workflowCode: string;
  readonly workflowVersion: number;
  readonly steps: readonly RoutePreviewStep[];
  /** True while nothing has registered a leave-aware availability provider. */
  readonly absenceCheckingInactive: boolean;
}

// ---------------------------------------------------------------------------
// Routing facts
// ---------------------------------------------------------------------------

/**
 * Gathers everything routing needs, from three modules.
 *
 * Assembled here rather than inside the pure resolver so the resolver stays
 * testable without a database — and so the simulator and the live router feed
 * the same function identical inputs.
 */
async function gatherFacts(
  actor: Actor,
  applicantAffiliationId: string,
  workflowId: string | null,
  asOf: Date,
): Promise<Result<RoutingFacts>> {
  const affiliation = await getAffiliation(actor, applicantAffiliationId);
  if (isErr(affiliation)) return affiliation;

  const assignment = await resolveAssignmentAsOf(actor, applicantAffiliationId, asOf);
  const designationId = isErr(assignment) ? null : assignment.data.designationId;
  const orgUnitId = isErr(assignment) ? null : assignment.data.orgUnitId;
  const reportsTo = isErr(assignment) ? null : assignment.data.reportsToAffiliationId;

  // The applicant's unit, then its ancestors nearest first.
  let orgUnitChain: readonly string[] = [];
  if (orgUnitId !== null) {
    const ancestors = await getAncestorUnitIds(actor, orgUnitId);
    orgUnitChain = [orgUnitId, ...(isErr(ancestors) ? [] : ancestors.data)];
  }

  const unitHeads: (string | null)[] = [];
  for (const unitId of orgUnitChain) {
    const head = await getUnitHead(actor, unitId, asOf);
    unitHeads.push(isErr(head) ? null : head.data);
  }

  // Leave Policy §3.3: which designation approves for the applicant's.
  let authorityDesignationId: string | null = null;
  if (designationId !== null) {
    const designation = await getDesignation(actor, designationId);
    authorityDesignationId = isErr(designation)
      ? null
      : designation.data.approvingAuthorityDesignationId;
  }

  const authorityHolders =
    authorityDesignationId === null
      ? []
      : await holdersOfDesignation(actor, authorityDesignationId, orgUnitChain, asOf);

  const delegationRows = await listLiveDelegations(asOf, workflowId);
  const delegations = new Map<string, string>();
  for (const row of delegationRows) {
    // A workflow-specific delegation beats a blanket one.
    if (row.workflowId !== null || !delegations.has(row.fromAffiliationId)) {
      delegations.set(row.fromAffiliationId, row.toAffiliationId);
    }
  }

  const candidates = [
    ...authorityHolders,
    ...unitHeads.filter((id): id is string => id !== null),
    ...(reportsTo === null ? [] : [reportsTo]),
  ];
  const unavailable = await unavailableOn([...new Set(candidates)], asOf);

  const fallbackApprovers = await hrManagerAffiliations(actor);

  return ok({
    applicantAffiliationId,
    applicantDesignationId: designationId,
    applicantOrgUnitId: orgUnitId,
    orgUnitChain,
    authorityDesignationId,
    authorityHolders,
    unitHeads,
    reportsToAffiliationId: reportsTo,
    delegations,
    unavailable,
    fallbackApprovers,
  });
}

/**
 * Active affiliations holding a designation, nearest in the org hierarchy first.
 *
 * "Nearest" matters: a university has several Deans, and a request from the
 * School of Management must reach that school's Dean rather than whichever one
 * the database happened to return first.
 */
async function holdersOfDesignation(
  actor: Actor,
  designationId: string,
  orgUnitChain: readonly string[],
  asOf: Date,
): Promise<readonly string[]> {
  const holders = await getAffiliationsHoldingDesignation(actor, designationId, asOf);
  if (isErr(holders)) return [];

  // Nearest first. A university has several Deans, and a request from the
  // School of Management must reach that school's Dean rather than whichever
  // one the database happened to return first.
  return [...holders.data]
    .map((holder) => {
      const index = holder.orgUnitId === null ? -1 : orgUnitChain.indexOf(holder.orgUnitId);
      return { id: holder.affiliationId, distance: index < 0 ? Number.MAX_SAFE_INTEGER : index };
    })
    .sort((a, b) => a.distance - b.distance)
    .map((holder) => holder.id);
}

/** Affiliations that can pick up a request routing could not place. */
async function hrManagerAffiliations(actor: Actor): Promise<readonly string[]> {
  const personIds = await getPersonIdsWithRole('HR_MANAGER');
  if (personIds.length === 0) return [];

  const affiliations = await getActiveAffiliationIdsForPeople(actor, personIds);
  return isErr(affiliations) ? [] : affiliations.data;
}

// ---------------------------------------------------------------------------
// Route preview — the simulator
// ---------------------------------------------------------------------------

type WorkflowRow = NonNullable<Awaited<ReturnType<typeof findActiveWorkflow>>>;

async function previewSteps(
  actor: Actor,
  workflow: WorkflowRow,
  facts: RoutingFacts,
  context: Record<string, unknown>,
  asOf: Date,
): Promise<readonly RoutePreviewStep[]> {
  const preview: RoutePreviewStep[] = [];

  for (const step of workflow.steps) {
    const applies = stepApplies(step.conditionExpression, context);
    if (!applies) {
      preview.push({
        sequence: step.sequence,
        name: step.name,
        approverResolution: step.approverResolution,
        applies: false,
        skippedBecause: describeCondition(step.conditionExpression),
        approvers: [],
        usedFallback: false,
        fallbackNote: null,
      });
      continue;
    }

    const definition: StepDefinition = {
      sequence: step.sequence,
      name: step.name,
      approverResolution: step.approverResolution,
      approverReferenceId: step.approverReferenceId,
      allowsDelegation: step.allowsDelegation,
    };

    const members =
      step.approverResolution === 'COMMITTEE' && step.approverReferenceId !== null
        ? (await listCommitteeMembers(step.approverReferenceId, asOf)).map((member) => ({
            affiliationId: member.affiliationId,
            roleInCommittee: member.roleInCommittee as CommitteeRole,
          }))
        : [];

    const holders =
      step.approverResolution === 'SPECIFIC_DESIGNATION' && step.approverReferenceId !== null
        ? await holdersOfDesignation(actor, step.approverReferenceId, facts.orgUnitChain, asOf)
        : step.approverResolution === 'ROLE' && step.approverReferenceId !== null
          ? await holdersOfRole(actor, step.approverReferenceId)
          : [];

    const outcome = resolveStepApprovers(definition, facts, members, holders);

    preview.push({
      sequence: step.sequence,
      name: step.name,
      approverResolution: step.approverResolution,
      applies: true,
      skippedBecause: null,
      approvers: outcome.approvers,
      usedFallback: outcome.kind === 'fallback',
      fallbackNote: outcome.kind === 'fallback' ? outcome.note : null,
    });
  }

  return preview;
}

async function holdersOfRole(actor: Actor, roleCode: string): Promise<readonly string[]> {
  const personIds = await getPersonIdsWithRole(roleCode);
  if (personIds.length === 0) return [];

  const affiliations = await getActiveAffiliationIdsForPeople(actor, personIds);
  return isErr(affiliations) ? [] : affiliations.data;
}

function describeCondition(condition: unknown): string {
  if (condition === null || condition === undefined) return 'no condition';
  const { field, op, value } = (condition ?? {}) as { field?: string; op?: string; value?: unknown };
  if (typeof field !== 'string') return 'condition not met';
  return `applies only when ${field} ${op ?? 'is'} ${JSON.stringify(value ?? null)}`;
}

/**
 * Simulates a route without side effects.
 *
 * Essential for the demo and for HR verification: the acceptance criterion is
 * that the simulator's output matches actual routing, which holds because both
 * call the same pure resolver over the same gathered facts.
 */
export async function previewRoute(
  actor: Actor,
  workflowCode: string,
  applicantAffiliationId: string,
  context: Record<string, unknown> = {},
  asOf: Date = new Date(),
): Promise<Result<RoutePreview>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  const workflow = await findActiveWorkflow(workflowCode);
  if (workflow === null) {
    return err(ERROR_CODES.CONFIGURATION_MISSING, `No active workflow with code ${workflowCode}.`);
  }

  const facts = await gatherFacts(actor, applicantAffiliationId, workflow.id, asOf);
  if (isErr(facts)) return facts;

  const { isAvailabilityProviderRegistered } = await import(
    '@/modules/platform/approval/domain/availability'
  );

  return ok({
    workflowCode: workflow.code,
    workflowVersion: workflow.version,
    steps: await previewSteps(actor, workflow, facts.data, context, asOf),
    absenceCheckingInactive: !isAvailabilityProviderRegistered(),
  });
}

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------

export interface SubmitForApprovalInput {
  readonly workflowCode: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly requestedByAffiliationId: string;
  readonly context?: Record<string, unknown>;
}

export async function submitForApproval(
  actor: Actor,
  input: SubmitForApprovalInput,
): Promise<Result<ApprovalRequestView>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_SUBMIT);
  if (isErr(allowed)) return allowed;

  const asOf = new Date();
  const workflow = await findActiveWorkflow(input.workflowCode);
  if (workflow === null) {
    return err(
      ERROR_CODES.CONFIGURATION_MISSING,
      `No active approval workflow with code ${input.workflowCode}. Configure one before submitting.`,
    );
  }

  const context = input.context ?? {};
  const facts = await gatherFacts(actor, input.requestedByAffiliationId, workflow.id, asOf);
  if (isErr(facts)) return facts;

  const preview = await previewSteps(actor, workflow, facts.data, context, asOf);
  const firstActive = preview.find((step) => step.applies);
  if (firstActive === undefined) {
    return err(
      ERROR_CODES.CONFIGURATION_MISSING,
      'Every step of that workflow was skipped by its conditions, so there is nobody to approve it.',
    );
  }

  return withTransaction(async (tx) => {
    const request = await insertRequest(
      {
        workflowId: workflow.id,
        entityType: input.entityType,
        entityId: input.entityId,
        requestedByAffiliationId: input.requestedByAffiliationId,
        status: 'PENDING',
        currentStepSequence: firstActive.sequence,
        context: JSON.parse(JSON.stringify(context)) as object,
        routingFallback: firstActive.usedFallback,
        routingNote: firstActive.fallbackNote,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await createActionsForSequence(request.id, workflow, preview, firstActive.sequence, actor, tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_REQUEST,
          entityId: request.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(request),
        },
      ],
      tx,
    );

    const view = await loadRequestView(request.id, tx);
    return view === null ? err(ERROR_CODES.INTERNAL_ERROR, 'The request could not be read back.') : ok(view);
  });
}

/** Creates the pending action rows for every step at one sequence. */
async function createActionsForSequence(
  requestId: string,
  workflow: WorkflowRow,
  preview: readonly RoutePreviewStep[],
  sequence: number,
  actor: Actor,
  tx: Tx,
): Promise<void> {
  const steps = workflow.steps.filter((step) => step.sequence === sequence);

  for (const step of steps) {
    const resolved = preview.find((entry) => entry.sequence === sequence && entry.name === step.name);
    if (resolved === undefined || !resolved.applies) continue;

    await insertActions(
      resolved.approvers.map((approver) => ({
        approvalRequestId: requestId,
        stepId: step.id,
        actorAffiliationId: approver.affiliationId,
        actingForAffiliationId: approver.actingForAffiliationId,
        sequence,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      })),
      tx,
    );
  }
}

// ---------------------------------------------------------------------------
// Acting
// ---------------------------------------------------------------------------

export interface ActInput {
  readonly requestId: string;
  readonly actorAffiliationId: string;
  readonly action: ApprovalActionType;
  readonly comments?: string | null;
}

/**
 * Records one approver's decision and advances the request if the step is done.
 *
 * A step is done when every non-parallel approver has acted, or when a
 * committee's quorum rule is satisfied. Advancing re-resolves the next step's
 * approvers *now* rather than at submission, so a transfer or a delegation that
 * happened in the meantime is honoured.
 */
export async function act(actor: Actor, input: ActInput): Promise<Result<ApprovalRequestView>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_ACT);
  if (isErr(allowed)) return allowed;

  // Everything below the transaction is read-and-decide. Routing the *next*
  // step needs a dozen queries across three modules, and doing that inside the
  // transaction held a connection open long enough to blow the timeout against
  // a remote database. The writes are what belong in the transaction.
  const request = await findRequest(input.requestId);
  if (request === null) return err(ERROR_CODES.NOT_FOUND, 'No such approval request.');
  if (request.status !== 'PENDING') {
    return err(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      `That request is already ${request.status.toLowerCase()}.`,
    );
  }

  const pending = await findPendingAction(request.id, input.actorAffiliationId, request.currentStepSequence);
  if (pending === null) {
    return err(ERROR_CODES.PERMISSION_DENIED, 'This request is not waiting on you at its current step.');
  }

  if (input.action === 'RETURN' && (input.comments ?? '').trim().length === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'Say what needs changing when returning a request.', [
      { field: 'comments', message: 'is required when returning' },
    ]);
  }

  // Resolved speculatively, before the transaction opens. It is used only if
  // this decision turns out to complete the step; re-resolving now rather than
  // at submission is what makes a delegation created since then take effect.
  const prospectiveNext = nextApplicableSequence(request, request.currentStepSequence);
  let nextStepPreview: readonly RoutePreviewStep[] = [];
  if (prospectiveNext !== null) {
    const facts = await gatherFacts(actor, request.requestedByAffiliationId, request.workflowId, new Date());
    if (!isErr(facts)) {
      nextStepPreview = await previewSteps(
        actor,
        request.workflow as WorkflowRow,
        facts.data,
        (request.context ?? {}) as Record<string, unknown>,
        new Date(),
      );
    }
  }

  return withTransaction(async (tx) => {
    // Re-checked inside the transaction: somebody else may have acted between
    // the read above and this write.
    const stillPending = await findPendingAction(
      request.id,
      input.actorAffiliationId,
      request.currentStepSequence,
      tx,
    );
    if (stillPending === null) {
      return err(ERROR_CODES.CONCURRENCY_CONFLICT, 'That request has moved on since you opened it.');
    }

    const taken = await recordActionTaken(stillPending.id, input.action, input.comments ?? null, tx);
    const entries: AuditEntry[] = [
      {
        entityType: ENTITY_ACTION,
        entityId: taken.id,
        action: input.action === 'REJECT' ? 'REJECT' : 'APPROVE',
        changedFields: {
          action: { old: null, new: input.action },
          ...(taken.actingForAffiliationId === null
            ? {}
            : { actingFor: { old: null, new: taken.actingForAffiliationId } }),
        },
      },
    ];

    const outcome = await resolveStepOutcome(request, request.currentStepSequence, tx);
    let finalStatus: ApprovalRequestView['status'] = request.status;
    let nextSequence = request.currentStepSequence;
    let completedAt: Date | null = null;

    if (input.action === 'RETURN') {
      // A return ends the request and hands it back to the applicant to amend.
      finalStatus = 'RETURNED';
      completedAt = new Date();
    } else if (outcome === 'REJECTED') {
      const step = request.workflow.steps.find((row) => row.id === stillPending.stepId);
      if (step?.onReject === 'RETURN_TO_STEP' && step.returnToSequence !== null) {
        finalStatus = 'RETURNED';
        nextSequence = step.returnToSequence;
      } else {
        finalStatus = 'REJECTED';
        completedAt = new Date();
      }
    } else if (outcome === 'APPROVED') {
      if (prospectiveNext === null) {
        finalStatus = 'APPROVED';
        completedAt = new Date();
      } else {
        nextSequence = prospectiveNext;
      }
    }

    if (finalStatus !== request.status || nextSequence !== request.currentStepSequence) {
      await updateRequest(
        request.id,
        {
          status: finalStatus,
          currentStepSequence: nextSequence,
          completedAt,
          updatedBy: actor.userAccountId,
        },
        tx,
      );
      entries.push({
        entityType: ENTITY_REQUEST,
        entityId: request.id,
        action: finalStatus === 'REJECTED' ? 'REJECT' : 'APPROVE',
        changedFields: {
          status: { old: request.status, new: finalStatus },
          currentStepSequence: { old: request.currentStepSequence, new: nextSequence },
        },
      });

      if (finalStatus === 'PENDING' && nextSequence !== request.currentStepSequence) {
        await createActionsForSequence(
          request.id,
          request.workflow as WorkflowRow,
          nextStepPreview,
          nextSequence,
          actor,
          tx,
        );
      }
    }

    await recordAudit(actor, entries, tx);

    const view = await loadRequestView(request.id, tx);
    if (view === null) return err(ERROR_CODES.INTERNAL_ERROR, 'The request could not be read back.');

    // Published after the writes, outside anybody's expectation of atomicity:
    // a broken subscriber must not roll back an approval (CLAUDE.md §2.6).
    if (finalStatus === 'APPROVED' || finalStatus === 'REJECTED' || finalStatus === 'RETURNED') {
      await publishOutcome(finalStatus, request.id, actor);
    }

    return ok(view);
  });
}

/** Whether the current sequence has reached a decision. */
async function resolveStepOutcome(
  request: NonNullable<Awaited<ReturnType<typeof findRequest>>>,
  sequence: number,
  tx: Tx,
): Promise<'PENDING' | 'APPROVED' | 'REJECTED'> {
  const actions = await listActionsAtSequence(request.id, sequence, tx);
  const steps = request.workflow.steps.filter((step) => step.sequence === sequence);
  const committeeStep = steps.find((step) => step.approverResolution === 'COMMITTEE');

  if (committeeStep !== undefined && committeeStep.approverReferenceId !== null) {
    const committee = await findCommittee(committeeStep.approverReferenceId, tx);
    const members = await listCommitteeMembers(committeeStep.approverReferenceId, new Date(), tx);
    return evaluateQuorum(
      (committee?.quorumType ?? 'MAJORITY') as QuorumType,
      members.map((member) => ({
        affiliationId: member.affiliationId,
        roleInCommittee: member.roleInCommittee as CommitteeRole,
      })),
      actions
        .filter((action) => action.action !== null)
        .map((action) => ({
          affiliationId: action.actorAffiliationId,
          action: action.action as ApprovalActionType,
        })),
    );
  }

  if (actions.some((action) => action.action === 'REJECT')) return 'REJECTED';
  return actions.every((action) => action.action !== null) ? 'APPROVED' : 'PENDING';
}

function nextApplicableSequence(
  request: NonNullable<Awaited<ReturnType<typeof findRequest>>>,
  current: number,
): number | null {
  const context = (request.context ?? {}) as Record<string, unknown>;
  const later = request.workflow.steps
    .filter((step) => step.sequence > current)
    .filter((step) => stepApplies(step.conditionExpression, context))
    .map((step) => step.sequence)
    .sort((a, b) => a - b);
  return later[0] ?? null;
}

async function publishOutcome(
  status: 'APPROVED' | 'REJECTED' | 'RETURNED',
  requestId: string,
  actor: Actor,
): Promise<void> {
  const name =
    status === 'APPROVED'
      ? 'approval.request.approved'
      : status === 'REJECTED'
        ? 'approval.request.rejected'
        : 'approval.request.returned';

  await events.publish(name as never, { requestId } as never, {
    actorAffiliationId: actor.affiliationId,
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function loadRequestView(id: string, tx?: Tx): Promise<ApprovalRequestView | null> {
  const row = await findRequest(id, tx);
  if (row === null) return null;

  return {
    id: row.id,
    workflowId: row.workflowId,
    workflowCode: row.workflow.code,
    entityType: row.entityType,
    entityId: row.entityId,
    requestedByAffiliationId: row.requestedByAffiliationId,
    status: row.status,
    currentStepSequence: row.currentStepSequence,
    context: (row.context ?? {}) as Record<string, unknown>,
    routingFallback: row.routingFallback,
    routingNote: row.routingNote,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
    actions: row.actions.map((action) => ({
      id: action.id,
      sequence: action.sequence,
      stepId: action.stepId,
      actorAffiliationId: action.actorAffiliationId,
      actingForAffiliationId: action.actingForAffiliationId,
      action: action.action,
      comments: action.comments,
      actedAt: action.actedAt,
      createdAt: action.createdAt,
    })),
  };
}

export async function getRequest(actor: Actor, id: string): Promise<Result<ApprovalRequestView>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  const view = await loadRequestView(id);
  return view === null ? err(ERROR_CODES.NOT_FOUND, 'No such approval request.') : ok(view);
}

export async function getRequestHistory(
  actor: Actor,
  entityType: string,
  entityId: string,
): Promise<Result<readonly ApprovalRequestView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findRequestsFor(entityType, entityId);
  const views: ApprovalRequestView[] = [];
  for (const row of rows) {
    const view = await loadRequestView(row.id);
    if (view !== null) views.push(view);
  }
  return ok(views);
}

export interface PendingApprovalView {
  readonly actionId: string;
  readonly request: ApprovalRequestView;
  readonly stepName: string;
  readonly actingForAffiliationId: string | null;
  readonly waitingSince: Date;
  readonly slaHours: number | null;
  readonly isOverdue: boolean;
}

/** Everything waiting on one person, across every module. */
export async function getPendingFor(
  actor: Actor,
  affiliationId: string,
): Promise<Result<readonly PendingApprovalView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findPendingFor(affiliationId);
  const now = Date.now();
  const views: PendingApprovalView[] = [];

  for (const row of rows) {
    const request = await loadRequestView(row.approvalRequestId);
    if (request === null) continue;
    views.push({
      actionId: row.id,
      request,
      stepName: row.step.name,
      actingForAffiliationId: row.actingForAffiliationId,
      waitingSince: row.createdAt,
      slaHours: row.step.slaHours,
      isOverdue:
        row.step.slaHours !== null && now > row.createdAt.getTime() + row.step.slaHours * 3_600_000,
    });
  }

  return ok(views);
}

type WorkflowWithSteps = Awaited<ReturnType<typeof listWorkflows>>[number];

function toWorkflowView(workflow: WorkflowWithSteps): ApprovalWorkflowView {
  return {
    id: workflow.id,
    code: workflow.code,
    name: workflow.name,
    module: workflow.module,
    entityType: workflow.entityType,
    version: workflow.version,
    status: workflow.status,
    steps: workflow.steps.map((step) => ({
      id: step.id,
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
  };
}

export interface ApproverBacklog {
  readonly approverAffiliationId: string;
  readonly actingForAffiliationId: string | null;
  readonly waiting: number;
  readonly overdue: number;
  /** Age of the oldest request in the queue, in whole days. */
  readonly oldestDays: number;
  readonly entityTypes: readonly string[];
}

/**
 * Who is holding up what, across the university.
 *
 * The pending approvals report (PRD Phase 12) is a report about *approvers*
 * rather than about requests: an approver with eleven requests, the oldest nine
 * days old, is the finding. Ageing is measured from when the request reached
 * them, not from when it was raised — an approver is not accountable for the
 * time it spent with somebody else.
 */
export async function getPendingByApprover(actor: Actor): Promise<Result<readonly ApproverBacklog[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findAllPending();
  const now = Date.now();
  const byApprover = new Map<string, { waiting: number; overdue: number; oldest: number; types: Set<string>; actingFor: string | null }>();

  for (const row of rows) {
    const bucket = byApprover.get(row.actorAffiliationId) ?? {
      waiting: 0,
      overdue: 0,
      oldest: 0,
      types: new Set<string>(),
      actingFor: row.actingForAffiliationId,
    };

    bucket.waiting += 1;
    const ageDays = Math.floor((now - row.createdAt.getTime()) / 86_400_000);
    bucket.oldest = Math.max(bucket.oldest, ageDays);
    bucket.types.add(row.approvalRequest.entityType);
    if (row.step.slaHours !== null && now > row.createdAt.getTime() + row.step.slaHours * 3_600_000) {
      bucket.overdue += 1;
    }

    byApprover.set(row.actorAffiliationId, bucket);
  }

  return ok(
    [...byApprover.entries()]
      .map(([approverAffiliationId, bucket]) => ({
        approverAffiliationId,
        actingForAffiliationId: bucket.actingFor,
        waiting: bucket.waiting,
        overdue: bucket.overdue,
        oldestDays: bucket.oldest,
        entityTypes: [...bucket.types],
      }))
      .sort((a, b) => b.overdue - a.overdue || b.oldestDays - a.oldestDays || b.waiting - a.waiting),
  );
}

export async function getWorkflows(actor: Actor): Promise<Result<readonly ApprovalWorkflowView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  return ok((await listWorkflows()).map(toWorkflowView));
}

export async function getCommittees(actor: Actor) {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;

  const committees = await listCommittees();
  const withMembers = [];
  for (const committee of committees) {
    const members = await listCommitteeMembers(committee.id, new Date());
    withMembers.push({
      id: committee.id,
      code: committee.code,
      name: committee.name,
      quorumType: committee.quorumType as QuorumType,
      status: committee.status,
      members: members.map((member) => ({
        id: member.id,
        affiliationId: member.affiliationId,
        roleInCommittee: member.roleInCommittee as CommitteeRole,
        validFrom: member.validFrom,
        validTo: member.validTo,
      })),
      stillNeeded: votesStillNeeded(committee.quorumType as QuorumType, members.length, 0),
    });
  }
  return ok(withMembers);
}

export async function getMyDelegations(actor: Actor, affiliationId: string) {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_READ);
  if (isErr(allowed)) return allowed;
  return ok(await listDelegationsFrom(affiliationId));
}

// ---------------------------------------------------------------------------
// Configuration mutations
// ---------------------------------------------------------------------------

export interface CreateWorkflowInput {
  readonly code: string;
  readonly name: string;
  readonly module: string;
  readonly entityType: string;
  readonly steps: readonly {
    sequence: number;
    name: string;
    approverResolution: StepDefinition['approverResolution'];
    approverReferenceId?: string | null;
    isParallel?: boolean;
    allowsDelegation?: boolean;
    slaHours?: number | null;
    onReject?: 'TERMINATE' | 'RETURN_TO_STEP';
    returnToSequence?: number | null;
    conditionExpression?: unknown;
  }[];
  readonly activate?: boolean;
}

export async function createWorkflow(
  actor: Actor,
  input: CreateWorkflowInput,
): Promise<Result<ApprovalWorkflowView>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_MANAGE);
  if (isErr(allowed)) return allowed;

  const valid = validateWorkflowSteps(
    input.steps.map((step) => ({
      sequence: step.sequence,
      name: step.name,
      approverResolution: step.approverResolution,
      approverReferenceId: step.approverReferenceId ?? null,
      allowsDelegation: step.allowsDelegation ?? true,
    })),
  );
  if (isErr(valid)) return valid;

  return withTransaction(async (tx) => {
    // A new version rather than an edit, so requests in flight keep the route
    // they were submitted under.
    const existing = await findActiveWorkflow(input.code, tx);
    const version = (existing?.version ?? 0) + 1;

    const workflow = await insertWorkflow(
      {
        code: input.code.trim().toUpperCase(),
        name: input.name.trim(),
        module: input.module,
        entityType: input.entityType,
        version,
        status: input.activate === true ? 'ACTIVE' : 'DRAFT',
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await insertSteps(
      workflow.id,
      input.steps.map((step) => ({
        sequence: step.sequence,
        name: step.name,
        approverResolution: step.approverResolution,
        approverReferenceId: step.approverReferenceId ?? null,
        isParallel: step.isParallel ?? false,
        allowsDelegation: step.allowsDelegation ?? true,
        slaHours: step.slaHours ?? null,
        onReject: step.onReject ?? 'TERMINATE',
        returnToSequence: step.returnToSequence ?? null,
        conditionExpression:
          step.conditionExpression === undefined || step.conditionExpression === null
            ? undefined
            : (JSON.parse(JSON.stringify(step.conditionExpression)) as object),
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      })),
      tx,
    );

    if (input.activate === true && existing !== null) {
      await setWorkflowStatus(existing.id, 'RETIRED', tx);
    }

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_WORKFLOW,
          entityId: workflow.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(workflow),
        },
      ],
      tx,
    );

    // Read back inside the transaction. Reading through the ordinary client
    // here cannot see rows this transaction has not committed yet, so the
    // lookup found nothing and every save failed with an internal error — the
    // workflow designer could not save at all until this was passed `tx`.
    const view = (await listWorkflows(tx)).find((row) => row.id === workflow.id);
    return view === undefined
      ? err(ERROR_CODES.INTERNAL_ERROR, 'The workflow could not be read back.')
      : ok(toWorkflowView(view));
  });
}

export async function createCommittee(
  actor: Actor,
  input: { code: string; name: string; quorumType: QuorumType },
): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const row = await insertCommittee(
      {
        code: input.code.trim().toUpperCase(),
        name: input.name.trim(),
        quorumType: input.quorumType,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await recordAudit(
      actor,
      [{ entityType: ENTITY_COMMITTEE, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );
    return ok(row.id);
  });
}

export async function addCommitteeMember(
  actor: Actor,
  input: {
    committeeId: string;
    affiliationId: string;
    roleInCommittee: CommitteeRole;
    validFrom: Date;
    validTo?: Date | null;
  },
): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const row = await insertCommitteeMember(
      {
        committeeId: input.committeeId,
        affiliationId: input.affiliationId,
        roleInCommittee: input.roleInCommittee,
        validFrom: toCalendarDay(input.validFrom),
        validTo: input.validTo == null ? null : toCalendarDay(input.validTo),
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await recordAudit(
      actor,
      [{ entityType: ENTITY_COMMITTEE, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );
    return ok(row.id);
  });
}

export interface DelegateInput {
  readonly fromAffiliationId: string;
  readonly toAffiliationId: string;
  readonly workflowId?: string | null;
  readonly validFrom: Date;
  readonly validTo?: Date | null;
  readonly reason?: string | null;
}

export async function delegate(actor: Actor, input: DelegateInput): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_DELEGATE);
  if (isErr(allowed)) return allowed;

  if (input.fromAffiliationId === input.toAffiliationId) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'You cannot delegate to yourself.', [
      { field: 'toAffiliationId', message: 'must be somebody else' },
    ]);
  }

  return withTransaction(async (tx) => {
    const row = await insertDelegation(
      {
        fromAffiliationId: input.fromAffiliationId,
        toAffiliationId: input.toAffiliationId,
        workflowId: input.workflowId ?? null,
        validFrom: toCalendarDay(input.validFrom),
        validTo: input.validTo == null ? null : toCalendarDay(input.validTo),
        reason: input.reason ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_DELEGATION,
          entityId: row.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(row),
        },
      ],
      tx,
    );
    return ok(row.id);
  });
}

export async function revokeDelegation(actor: Actor, delegationId: string): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.APPROVAL_DELEGATE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    await softDeleteDelegation(delegationId, actor.userAccountId, tx);
    await recordAudit(
      actor,
      [{ entityType: ENTITY_DELEGATION, entityId: delegationId, action: 'DELETE', changedFields: null }],
      tx,
    );
    return ok(undefined);
  });
}
