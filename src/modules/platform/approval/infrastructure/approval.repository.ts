import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

/** The active version of a workflow code. Retired versions stay for requests in flight. */
export async function findActiveWorkflow(code: string, tx?: Tx) {
  return handle(tx).approvalWorkflow.findFirst({
    where: { code, status: 'ACTIVE', deletedAt: null },
    orderBy: { version: 'desc' },
    include: { steps: { where: { deletedAt: null }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] } },
  });
}

export async function findWorkflowById(id: string, tx?: Tx) {
  return handle(tx).approvalWorkflow.findFirst({
    where: { id, deletedAt: null },
    include: { steps: { where: { deletedAt: null }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] } },
  });
}

export async function listWorkflows(tx?: Tx) {
  return handle(tx).approvalWorkflow.findMany({
    where: { deletedAt: null },
    include: { steps: { where: { deletedAt: null }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] } },
    orderBy: [{ module: 'asc' }, { code: 'asc' }, { version: 'desc' }],
  });
}

export async function insertWorkflow(data: Prisma.ApprovalWorkflowUncheckedCreateInput, tx?: Tx) {
  return handle(tx).approvalWorkflow.create({ data });
}

export async function insertSteps(
  workflowId: string,
  steps: readonly Omit<Prisma.ApprovalWorkflowStepUncheckedCreateInput, 'workflowId'>[],
  tx?: Tx,
) {
  if (steps.length === 0) return;
  await handle(tx).approvalWorkflowStep.createMany({
    data: steps.map((step) => ({ ...step, workflowId })),
  });
}

export async function setWorkflowStatus(id: string, status: 'DRAFT' | 'ACTIVE' | 'RETIRED', tx?: Tx) {
  return handle(tx).approvalWorkflow.update({ where: { id }, data: { status } });
}

// ---------------------------------------------------------------------------
// Committees
// ---------------------------------------------------------------------------

export async function findCommittee(id: string, tx?: Tx) {
  return handle(tx).committee.findFirst({ where: { id, deletedAt: null } });
}

export async function findCommitteeByCode(code: string, tx?: Tx) {
  return handle(tx).committee.findFirst({ where: { code, deletedAt: null } });
}

export async function listCommittees(tx?: Tx) {
  return handle(tx).committee.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } });
}

/** Members whose term covers `asOf`. A lapsed member cannot hold up a quorum. */
export async function listCommitteeMembers(committeeId: string, asOf: Date, tx?: Tx) {
  return handle(tx).committeeMember.findMany({
    where: {
      committeeId,
      deletedAt: null,
      validFrom: { lte: asOf },
      OR: [{ validTo: null }, { validTo: { gte: asOf } }],
    },
    orderBy: { roleInCommittee: 'asc' },
  });
}

export async function insertCommittee(data: Prisma.CommitteeUncheckedCreateInput, tx?: Tx) {
  return handle(tx).committee.create({ data });
}

export async function insertCommitteeMember(data: Prisma.CommitteeMemberUncheckedCreateInput, tx?: Tx) {
  return handle(tx).committeeMember.create({ data });
}

// ---------------------------------------------------------------------------
// Requests and actions
// ---------------------------------------------------------------------------

export async function insertRequest(data: Prisma.ApprovalRequestUncheckedCreateInput, tx?: Tx) {
  return handle(tx).approvalRequest.create({ data });
}

export async function findRequest(id: string, tx?: Tx) {
  return handle(tx).approvalRequest.findFirst({
    where: { id, deletedAt: null },
    include: {
      workflow: { include: { steps: { where: { deletedAt: null }, orderBy: { sequence: 'asc' } } } },
      actions: { where: { deletedAt: null }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] },
    },
  });
}

export async function findRequestsFor(entityType: string, entityId: string, tx?: Tx) {
  return handle(tx).approvalRequest.findMany({
    where: { entityType, entityId, deletedAt: null },
    include: {
      workflow: true,
      actions: { where: { deletedAt: null }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function updateRequest(id: string, data: Prisma.ApprovalRequestUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).approvalRequest.update({ where: { id }, data });
}

export async function insertActions(
  actions: readonly Prisma.ApprovalActionUncheckedCreateInput[],
  tx?: Tx,
) {
  if (actions.length === 0) return;
  await handle(tx).approvalAction.createMany({ data: [...actions], skipDuplicates: true });
}

export async function findPendingAction(
  requestId: string,
  actorAffiliationId: string,
  sequence: number,
  tx?: Tx,
) {
  return handle(tx).approvalAction.findFirst({
    where: { approvalRequestId: requestId, actorAffiliationId, sequence, action: null, deletedAt: null },
  });
}

export async function recordActionTaken(
  id: string,
  action: 'APPROVE' | 'REJECT' | 'RETURN' | 'ABSTAIN',
  comments: string | null,
  tx?: Tx,
) {
  return handle(tx).approvalAction.update({
    where: { id },
    data: { action, comments, actedAt: new Date() },
  });
}

export async function listActionsAtSequence(requestId: string, sequence: number, tx?: Tx) {
  return handle(tx).approvalAction.findMany({
    where: { approvalRequestId: requestId, sequence, deletedAt: null },
  });
}

/**
 * Everything waiting on one person.
 *
 * Includes requests delegated to them: `actor_affiliation_id` is always who
 * must act, with `acting_for_affiliation_id` recording whose authority it is.
 */
export async function findPendingFor(affiliationId: string, tx?: Tx) {
  return handle(tx).approvalAction.findMany({
    where: {
      actorAffiliationId: affiliationId,
      action: null,
      deletedAt: null,
      approvalRequest: { status: 'PENDING', deletedAt: null },
    },
    include: { approvalRequest: { include: { workflow: true } }, step: true },
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * Every pending action, whoever it is addressed to.
 *
 * The queue-by-approver read, for the pending approvals report. Distinct from
 * `findOverdueActions`, which answers a narrower question for the reminder job:
 * this one includes requests still comfortably inside their service level,
 * because a report about ageing has to show what is not yet late.
 */
export async function findAllPending(tx?: Tx) {
  return handle(tx).approvalAction.findMany({
    where: {
      action: null,
      deletedAt: null,
      approvalRequest: { status: 'PENDING', deletedAt: null },
    },
    include: { approvalRequest: { include: { workflow: true } }, step: true },
    orderBy: { createdAt: 'asc' },
  });
}

/** Pending actions past their service level. Drives `approval.slaCheck`. */
export async function findOverdueActions(now: Date, tx?: Tx) {
  const rows = await handle(tx).approvalAction.findMany({
    where: { action: null, deletedAt: null, approvalRequest: { status: 'PENDING', deletedAt: null } },
    include: { approvalRequest: true, step: true },
  });

  return rows.filter((row) => {
    if (row.step.slaHours === null) return false;
    const dueAt = row.createdAt.getTime() + row.step.slaHours * 3_600_000;
    return now.getTime() > dueAt;
  });
}

// ---------------------------------------------------------------------------
// Delegations
// ---------------------------------------------------------------------------

export async function listLiveDelegations(asOf: Date, workflowId: string | null, tx?: Tx) {
  return handle(tx).approvalDelegation.findMany({
    where: {
      deletedAt: null,
      validFrom: { lte: asOf },
      OR: [{ validTo: null }, { validTo: { gte: asOf } }],
      // A delegation with no workflow covers every one.
      ...(workflowId === null ? {} : { AND: [{ OR: [{ workflowId: null }, { workflowId }] }] }),
    },
  });
}

export async function listDelegationsFrom(fromAffiliationId: string, tx?: Tx) {
  return handle(tx).approvalDelegation.findMany({
    where: { fromAffiliationId, deletedAt: null },
    orderBy: { validFrom: 'desc' },
  });
}

export async function insertDelegation(data: Prisma.ApprovalDelegationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).approvalDelegation.create({ data });
}

export async function softDeleteDelegation(id: string, updatedBy: string | null, tx?: Tx) {
  return handle(tx).approvalDelegation.update({
    where: { id },
    data: { deletedAt: new Date(), updatedBy },
  });
}
