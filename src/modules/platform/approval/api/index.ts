/**
 * platform/approval — Workflows, routing, committees, delegation, decisions
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * The engine knows nothing about what it is approving. A request carries an
 * entity type, an entity id and a bag of context, and routes on the
 * *applicant's designation*. That is what lets lifecycle, recruitment and
 * performance reuse it unchanged in later releases.
 *
 * Publishes `approval.request.approved`, `.rejected` and `.returned`.
 */
export {
  runApprovalSlaCheck,
  type ApprovalJobOutcome,
} from '@/modules/platform/approval/application/approval-jobs.service';

export {
  act,
  addCommitteeMember,
  createCommittee,
  createWorkflow,
  delegate,
  getCommittees,
  getMyDelegations,
  getPendingByApprover,
  getPendingFor,
  getRequest,
  getRequestHistory,
  getWorkflows,
  previewRoute,
  revokeDelegation,
  submitForApproval,
  type ActInput,
  type ApprovalActionView,
  type ApprovalRequestView,
  type ApprovalStepView,
  type ApprovalWorkflowView,
  type ApproverBacklog,
  type CreateWorkflowInput,
  type DelegateInput,
  type PendingApprovalView,
  type RoutePreview,
  type RoutePreviewStep,
  type SubmitForApprovalInput,
} from '@/modules/platform/approval/application/approval.service';

export {
  isAvailabilityProviderRegistered,
  resetAvailabilityProvider,
  setAvailabilityProvider,
  type AvailabilityProvider,
} from '@/modules/platform/approval/domain/availability';

export {
  APPROVAL_ACTIONS,
  APPROVER_RESOLUTIONS,
  COMMITTEE_ROLES,
  QUORUM_TYPES,
  evaluateQuorum,
  resolveStepApprovers,
  stepApplies,
  validateWorkflowSteps,
  votesStillNeeded,
  type ApprovalActionType,
  type ApproverResolution,
  type CommitteeRole,
  type QuorumType,
  type ResolvedApprover,
  type RoutingFacts,
  type StepDefinition,
} from '@/modules/platform/approval/domain/routing';
