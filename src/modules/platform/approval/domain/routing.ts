/**
 * Routing rules. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * The resolution order in the PRD, expressed as data the service can gather and
 * a function that decides. Keeping the decision pure is what makes the route
 * simulator honest: the simulator and the real router call the same function
 * with the same inputs, so "what the simulator showed" and "where it actually
 * went" cannot diverge.
 */
import { ERROR_CODES, err, ok, type Result } from '@/lib/result';

export const APPROVER_RESOLUTIONS = [
  'DESIGNATION_AUTHORITY',
  'SPECIFIC_DESIGNATION',
  'ORG_UNIT_HEAD',
  'ROLE',
  'COMMITTEE',
  'REPORTING_MANAGER',
] as const;
export type ApproverResolution = (typeof APPROVER_RESOLUTIONS)[number];

export const QUORUM_TYPES = ['ANY', 'MAJORITY', 'ALL', 'CHAIR_ONLY'] as const;
export type QuorumType = (typeof QUORUM_TYPES)[number];

export const APPROVAL_ACTIONS = ['APPROVE', 'REJECT', 'RETURN', 'ABSTAIN'] as const;
export type ApprovalActionType = (typeof APPROVAL_ACTIONS)[number];

export const COMMITTEE_ROLES = ['CHAIR', 'MEMBER', 'SECRETARY'] as const;
export type CommitteeRole = (typeof COMMITTEE_ROLES)[number];

/**
 * Everything routing needs to know, gathered by the service.
 *
 * Passed in rather than fetched so the decision stays pure and testable — and
 * so the simulator can feed it hypothetical facts.
 */
export interface RoutingFacts {
  readonly applicantAffiliationId: string;
  readonly applicantDesignationId: string | null;
  readonly applicantOrgUnitId: string | null;
  /** The applicant's org unit, then its ancestors, nearest first. */
  readonly orgUnitChain: readonly string[];
  /** Who holds the designation that approves for the applicant's, if anyone. */
  readonly authorityDesignationId: string | null;
  /** Affiliation ids holding `authorityDesignationId`, nearest in the hierarchy first. */
  readonly authorityHolders: readonly string[];
  /** Head of each unit in `orgUnitChain`, same order. Null where none is recorded. */
  readonly unitHeads: readonly (string | null)[];
  /** From the applicant's assignment. */
  readonly reportsToAffiliationId: string | null;
  /** Live delegations, keyed by the affiliation delegating. */
  readonly delegations: ReadonlyMap<string, string>;
  /** Affiliations known to be away, so ASM-14 escalation applies. */
  readonly unavailable: ReadonlySet<string>;
  /** Fallback recipients when nothing else resolves — HR managers. */
  readonly fallbackApprovers: readonly string[];
}

export type RoutingOutcome =
  | { readonly kind: 'resolved'; readonly approvers: readonly ResolvedApprover[] }
  | { readonly kind: 'fallback'; readonly approvers: readonly ResolvedApprover[]; readonly note: string };

export interface ResolvedApprover {
  /** Who will actually act. */
  readonly affiliationId: string;
  /** Whose authority they act under, when a delegation redirected the request. */
  readonly actingForAffiliationId: string | null;
  /** How this approver was arrived at, in words, for the simulator and the trail. */
  readonly via: string;
}

/**
 * Applies a delegation and the ASM-14 escalation to one candidate.
 *
 * Order matters and is stated by ASM-14: a delegation wins if one exists; only
 * an absence *without* a delegation escalates. Escalating first would ignore a
 * stand-in the authority deliberately nominated.
 */
function redirect(
  candidate: string,
  facts: RoutingFacts,
  escalateTo: readonly string[],
  via: string,
  allowsDelegation: boolean,
): ResolvedApprover | null {
  const delegate = allowsDelegation ? facts.delegations.get(candidate) : undefined;
  if (delegate !== undefined) {
    return { affiliationId: delegate, actingForAffiliationId: candidate, via: `${via}, acting on delegation` };
  }

  if (!facts.unavailable.has(candidate)) {
    return { affiliationId: candidate, actingForAffiliationId: null, via };
  }

  // ASM-14: away with no delegate, so escalate to the next authority up.
  for (const next of escalateTo) {
    if (next === candidate) continue;
    const nextDelegate = allowsDelegation ? facts.delegations.get(next) : undefined;
    if (nextDelegate !== undefined) {
      return {
        affiliationId: nextDelegate,
        actingForAffiliationId: next,
        via: `${via}, escalated past an absent approver, acting on delegation`,
      };
    }
    if (!facts.unavailable.has(next)) {
      return {
        affiliationId: next,
        actingForAffiliationId: null,
        via: `${via}, escalated past an absent approver`,
      };
    }
  }

  return null;
}

export interface StepDefinition {
  readonly sequence: number;
  readonly name: string;
  readonly approverResolution: ApproverResolution;
  readonly approverReferenceId: string | null;
  readonly allowsDelegation: boolean;
}

/**
 * Who must act on one step.
 *
 * Every path that cannot resolve ends at the fallback rather than at nothing.
 * A request routed to HR and flagged is visible and fixable; a request with no
 * approver is invisible, and the applicant finds out weeks later that it never
 * went anywhere.
 */
export function resolveStepApprovers(
  step: StepDefinition,
  facts: RoutingFacts,
  committeeMembers: readonly { affiliationId: string; roleInCommittee: CommitteeRole }[] = [],
  roleHolders: readonly string[] = [],
): RoutingOutcome {
  const fallback = (note: string): RoutingOutcome => ({
    kind: 'fallback',
    approvers: facts.fallbackApprovers.map((affiliationId) => ({
      affiliationId,
      actingForAffiliationId: null,
      via: 'routing could not be resolved, sent to HR',
    })),
    note,
  });

  switch (step.approverResolution) {
    case 'COMMITTEE': {
      const active = committeeMembers.filter((member) => member.affiliationId !== facts.applicantAffiliationId);
      if (active.length === 0) return fallback('the committee has no active members');
      return {
        kind: 'resolved',
        approvers: active.map((member) => ({
          affiliationId: member.affiliationId,
          actingForAffiliationId: null,
          via: `committee member (${member.roleInCommittee.toLowerCase()})`,
        })),
      };
    }

    case 'ROLE': {
      const holders = roleHolders.filter((id) => id !== facts.applicantAffiliationId);
      if (holders.length === 0) return fallback('nobody holds the required role');
      return {
        kind: 'resolved',
        approvers: holders.map((affiliationId) => ({
          affiliationId,
          actingForAffiliationId: null,
          via: 'holds the required role',
        })),
      };
    }

    case 'REPORTING_MANAGER': {
      if (facts.reportsToAffiliationId === null) {
        return fallback('the applicant has no reporting manager recorded');
      }
      const resolved = redirect(
        facts.reportsToAffiliationId,
        facts,
        headsOf(facts),
        'reporting manager',
        step.allowsDelegation,
      );
      return resolved === null
        ? fallback('the reporting manager is away and nobody above them is available')
        : { kind: 'resolved', approvers: [resolved] };
    }

    case 'ORG_UNIT_HEAD': {
      const resolved = resolveViaUnitHead(facts, step.allowsDelegation, 'head of the applicant’s org unit');
      return resolved === null
        ? fallback('no org unit head is recorded, or all of them are away')
        : { kind: 'resolved', approvers: [resolved] };
    }

    case 'SPECIFIC_DESIGNATION': {
      // Holders of the named designation are gathered by the service into
      // `roleHolders`, which doubles for this case.
      const holders = roleHolders.filter((id) => id !== facts.applicantAffiliationId);
      if (holders.length === 0) return fallback('nobody currently holds the required designation');
      const resolved = redirect(
        holders[0] as string,
        facts,
        holders.slice(1),
        'holds the named designation',
        step.allowsDelegation,
      );
      return resolved === null
        ? fallback('every holder of the required designation is away')
        : { kind: 'resolved', approvers: [resolved] };
    }

    case 'DESIGNATION_AUTHORITY': {
      // Leave Policy §3.3, then ASM-13.
      if (facts.authorityDesignationId !== null && facts.authorityHolders.length > 0) {
        const holders = facts.authorityHolders.filter((id) => id !== facts.applicantAffiliationId);
        if (holders.length > 0) {
          const resolved = redirect(
            holders[0] as string,
            facts,
            [...holders.slice(1), ...headsOf(facts)],
            'approving authority for the applicant’s designation (Policy 3.3)',
            step.allowsDelegation,
          );
          if (resolved !== null) return { kind: 'resolved', approvers: [resolved] };
        }
      }

      // ASM-13: no explicit mapping, or nobody holds it. Fall back to the head
      // of the applicant's org unit, and to the parent unit's head if the
      // applicant *is* that head.
      const resolved = resolveViaUnitHead(
        facts,
        step.allowsDelegation,
        facts.authorityDesignationId === null
          ? 'no designation mapping, so the org unit head (ASM-13)'
          : 'the mapped designation is unfilled, so the org unit head (ASM-13)',
      );
      return resolved === null
        ? fallback('no approving authority and no org unit head could be resolved')
        : { kind: 'resolved', approvers: [resolved] };
    }
  }
}

/** Every unit head above the applicant, nearest first, skipping the applicant. */
function headsOf(facts: RoutingFacts): readonly string[] {
  return facts.unitHeads.filter(
    (head): head is string => head !== null && head !== facts.applicantAffiliationId,
  );
}

/**
 * ASM-13's fallback: the head of the applicant's unit; if the applicant is that
 * head, the head of the parent unit.
 */
function resolveViaUnitHead(
  facts: RoutingFacts,
  allowsDelegation: boolean,
  via: string,
): ResolvedApprover | null {
  const candidates = headsOf(facts);
  if (candidates.length === 0) return null;

  const [nearest, ...rest] = candidates as [string, ...string[]];
  const isOwnUnitHead = facts.unitHeads[0] === facts.applicantAffiliationId;

  return redirect(
    nearest,
    facts,
    rest,
    isOwnUnitHead ? `${via}, taken from the parent unit because the applicant heads their own` : via,
    allowsDelegation,
  );
}

// ---------------------------------------------------------------------------
// Quorum
// ---------------------------------------------------------------------------

export interface CastVote {
  readonly affiliationId: string;
  readonly action: ApprovalActionType;
  readonly roleInCommittee?: CommitteeRole;
}

export type QuorumOutcome = 'PENDING' | 'APPROVED' | 'REJECTED';

/**
 * Whether a committee has reached a decision.
 *
 * A rejection is decisive under every quorum rule except CHAIR_ONLY, where only
 * the chair's vote counts at all. Abstentions never carry a decision but do
 * count towards ALL having voted, which is what lets a committee conclude when
 * a member deliberately declines to take a side.
 */
export function evaluateQuorum(
  quorum: QuorumType,
  members: readonly { affiliationId: string; roleInCommittee: CommitteeRole }[],
  votes: readonly CastVote[],
): QuorumOutcome {
  const chair = members.find((member) => member.roleInCommittee === 'CHAIR');

  if (quorum === 'CHAIR_ONLY') {
    const chairVote = votes.find((vote) => chair !== undefined && vote.affiliationId === chair.affiliationId);
    if (chairVote === undefined) return 'PENDING';
    return chairVote.action === 'APPROVE' ? 'APPROVED' : chairVote.action === 'REJECT' ? 'REJECTED' : 'PENDING';
  }

  const approvals = votes.filter((vote) => vote.action === 'APPROVE').length;
  const rejections = votes.filter((vote) => vote.action === 'REJECT').length;
  const total = members.length;

  if (rejections > 0 && quorum === 'ALL') return 'REJECTED';

  switch (quorum) {
    case 'ANY':
      if (approvals > 0) return 'APPROVED';
      return rejections === total && total > 0 ? 'REJECTED' : 'PENDING';

    case 'MAJORITY': {
      const needed = Math.floor(total / 2) + 1;
      if (approvals >= needed) return 'APPROVED';
      if (rejections >= needed) return 'REJECTED';
      // Nobody can still reach a majority.
      return approvals + (total - votes.length) < needed ? 'REJECTED' : 'PENDING';
    }

    case 'ALL':
      if (approvals === total && total > 0) return 'APPROVED';
      return 'PENDING';
  }
}

/** How many more approvals are needed. For the quorum progress display. */
export function votesStillNeeded(
  quorum: QuorumType,
  memberCount: number,
  approvals: number,
): number {
  switch (quorum) {
    case 'ANY':
      return Math.max(1 - approvals, 0);
    case 'MAJORITY':
      return Math.max(Math.floor(memberCount / 2) + 1 - approvals, 0);
    case 'ALL':
      return Math.max(memberCount - approvals, 0);
    case 'CHAIR_ONLY':
      return approvals > 0 ? 0 : 1;
  }
}

// ---------------------------------------------------------------------------
// Step conditions
// ---------------------------------------------------------------------------

export interface StepCondition {
  readonly field: string;
  readonly op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'exists';
  readonly value?: unknown;
}

/**
 * Whether a step applies to this request.
 *
 * A step with no condition always applies. A malformed condition also applies,
 * deliberately: skipping a step because its condition was unparseable would
 * quietly remove an approval nobody intended to remove.
 */
export function stepApplies(condition: unknown, context: Record<string, unknown>): boolean {
  if (condition === null || condition === undefined) return true;
  if (typeof condition !== 'object') return true;

  const { field, op, value } = condition as Partial<StepCondition>;
  if (typeof field !== 'string' || typeof op !== 'string') return true;

  const actual = context[field];

  switch (op) {
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'eq':
      return actual === value;
    case 'ne':
      return actual !== value;
    case 'in':
      return Array.isArray(value) && value.includes(actual);
    case 'gt':
      return typeof actual === 'number' && typeof value === 'number' && actual > value;
    case 'gte':
      return typeof actual === 'number' && typeof value === 'number' && actual >= value;
    case 'lt':
      return typeof actual === 'number' && typeof value === 'number' && actual < value;
    case 'lte':
      return typeof actual === 'number' && typeof value === 'number' && actual <= value;
    default:
      return true;
  }
}

/** Validates a workflow's step list before it is activated. */
export function validateWorkflowSteps(steps: readonly StepDefinition[]): Result<void> {
  if (steps.length === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A workflow needs at least one step.');
  }

  const sequences = steps.map((step) => step.sequence).sort((a, b) => a - b);
  if (sequences[0] !== 1) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'The first step must be sequence 1.');
  }

  // Gaps are permitted between parallel groups but not holes in the chain: a
  // request that advances past the last step of sequence 2 must find a 3.
  const distinct = [...new Set(sequences)];
  for (const [index, sequence] of distinct.entries()) {
    if (sequence !== index + 1) {
      return err(ERROR_CODES.VALIDATION_FAILED, `Step sequences must run 1, 2, 3… — found a gap at ${sequence}.`);
    }
  }

  return ok(undefined);
}
