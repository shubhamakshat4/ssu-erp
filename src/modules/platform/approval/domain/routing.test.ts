import { describe, expect, it } from 'vitest';

import {
  evaluateQuorum,
  resolveStepApprovers,
  stepApplies,
  validateWorkflowSteps,
  votesStillNeeded,
  type RoutingFacts,
  type StepDefinition,
} from '@/modules/platform/approval/domain/routing';

const facts = (overrides: Partial<RoutingFacts> = {}): RoutingFacts => ({
  applicantAffiliationId: 'applicant',
  applicantDesignationId: 'desig-assistant-professor',
  applicantOrgUnitId: 'dept-management',
  orgUnitChain: ['dept-management', 'school-management', 'campus'],
  authorityDesignationId: 'desig-dean',
  authorityHolders: ['dean'],
  unitHeads: ['hod', 'dean', 'vc'],
  reportsToAffiliationId: 'hod',
  delegations: new Map(),
  unavailable: new Set(),
  fallbackApprovers: ['hr-manager'],
  ...overrides,
});

const step = (overrides: Partial<StepDefinition> = {}): StepDefinition => ({
  sequence: 1,
  name: 'Approval',
  approverResolution: 'DESIGNATION_AUTHORITY',
  approverReferenceId: null,
  allowsDelegation: true,
  ...overrides,
});

describe('DESIGNATION_AUTHORITY — Leave Policy 3.3', () => {
  it('routes to whoever holds the mapped authority designation', () => {
    const outcome = resolveStepApprovers(step(), facts());
    expect(outcome.kind).toBe('resolved');
    expect(outcome.approvers[0]?.affiliationId).toBe('dean');
    expect(outcome.approvers[0]?.via).toContain('Policy 3.3');
  });

  it('never routes a request to the applicant themselves', () => {
    // A Dean applying for leave must not become their own approver.
    const outcome = resolveStepApprovers(
      step(),
      facts({ applicantAffiliationId: 'dean', authorityHolders: ['dean'], unitHeads: ['dean', 'vc'] }),
    );
    expect(outcome.approvers[0]?.affiliationId).not.toBe('dean');
  });

  it('falls back to the org unit head when no designation mapping exists (ASM-13)', () => {
    const outcome = resolveStepApprovers(
      step(),
      facts({ authorityDesignationId: null, authorityHolders: [] }),
    );
    expect(outcome.kind).toBe('resolved');
    expect(outcome.approvers[0]?.affiliationId).toBe('hod');
    expect(outcome.approvers[0]?.via).toContain('ASM-13');
  });

  it('falls back to the org unit head when the mapped designation is unfilled', () => {
    const outcome = resolveStepApprovers(step(), facts({ authorityHolders: [] }));
    expect(outcome.approvers[0]?.affiliationId).toBe('hod');
    expect(outcome.approvers[0]?.via).toContain('unfilled');
  });

  it('takes the parent unit’s head when the applicant heads their own unit (ASM-13)', () => {
    const outcome = resolveStepApprovers(
      step(),
      facts({
        applicantAffiliationId: 'hod',
        authorityDesignationId: null,
        authorityHolders: [],
        unitHeads: ['hod', 'dean', 'vc'],
      }),
    );
    expect(outcome.approvers[0]?.affiliationId).toBe('dean');
    expect(outcome.approvers[0]?.via).toContain('parent unit');
  });

  it('sends to HR and flags the request when nothing resolves at all', () => {
    const outcome = resolveStepApprovers(
      step(),
      facts({ authorityDesignationId: null, authorityHolders: [], unitHeads: [null, null] }),
    );
    expect(outcome.kind).toBe('fallback');
    expect(outcome.approvers[0]?.affiliationId).toBe('hr-manager');
    if (outcome.kind === 'fallback') expect(outcome.note).toBeTruthy();
  });
});

describe('delegation and absence — ASM-14', () => {
  it('routes to the delegate and records who they act for', () => {
    const outcome = resolveStepApprovers(step(), facts({ delegations: new Map([['dean', 'vice-dean']]) }));
    expect(outcome.approvers[0]?.affiliationId).toBe('vice-dean');
    expect(outcome.approvers[0]?.actingForAffiliationId).toBe('dean');
    expect(outcome.approvers[0]?.via).toContain('delegation');
  });

  it('escalates past an absent approver who nominated nobody', () => {
    const outcome = resolveStepApprovers(step(), facts({ unavailable: new Set(['dean']) }));
    expect(outcome.approvers[0]?.affiliationId).toBe('hod');
    expect(outcome.approvers[0]?.via).toContain('escalated');
  });

  it('prefers a delegation over escalating, even when the approver is away', () => {
    // ASM-14 states the order: delegate if one exists, escalate only if not.
    // Escalating first would ignore the stand-in they deliberately nominated.
    const outcome = resolveStepApprovers(
      step(),
      facts({ unavailable: new Set(['dean']), delegations: new Map([['dean', 'vice-dean']]) }),
    );
    expect(outcome.approvers[0]?.affiliationId).toBe('vice-dean');
    expect(outcome.approvers[0]?.actingForAffiliationId).toBe('dean');
  });

  it('escalates again when the next authority up is also away', () => {
    const outcome = resolveStepApprovers(
      step(),
      facts({ unavailable: new Set(['dean', 'hod']) }),
    );
    // 'dean' is the authority holder; escalation runs the unit heads: hod (away), dean (away), vc.
    expect(outcome.approvers[0]?.affiliationId).toBe('vc');
  });

  it('ignores a delegation on a step that does not allow one', () => {
    const outcome = resolveStepApprovers(
      step({ allowsDelegation: false }),
      facts({ delegations: new Map([['dean', 'vice-dean']]) }),
    );
    expect(outcome.approvers[0]?.affiliationId).toBe('dean');
  });

  it('falls back to HR when everyone in the chain is away', () => {
    const outcome = resolveStepApprovers(
      step(),
      facts({ unavailable: new Set(['dean', 'hod', 'vc']) }),
    );
    expect(outcome.kind).toBe('fallback');
  });
});

describe('other resolutions', () => {
  it('ORG_UNIT_HEAD routes to the nearest head', () => {
    const outcome = resolveStepApprovers(step({ approverResolution: 'ORG_UNIT_HEAD' }), facts());
    expect(outcome.approvers[0]?.affiliationId).toBe('hod');
  });

  it('REPORTING_MANAGER routes to the assignment’s reports-to', () => {
    const outcome = resolveStepApprovers(step({ approverResolution: 'REPORTING_MANAGER' }), facts());
    expect(outcome.approvers[0]?.affiliationId).toBe('hod');
  });

  it('REPORTING_MANAGER falls back when nobody is recorded', () => {
    const outcome = resolveStepApprovers(
      step({ approverResolution: 'REPORTING_MANAGER' }),
      facts({ reportsToAffiliationId: null }),
    );
    expect(outcome.kind).toBe('fallback');
  });

  it('ROLE routes to every holder of the role', () => {
    const outcome = resolveStepApprovers(step({ approverResolution: 'ROLE' }), facts(), [], ['a', 'b']);
    expect(outcome.approvers.map((approver) => approver.affiliationId)).toEqual(['a', 'b']);
  });

  it('COMMITTEE creates one approver per active member', () => {
    const outcome = resolveStepApprovers(step({ approverResolution: 'COMMITTEE' }), facts(), [
      { affiliationId: 'chair', roleInCommittee: 'CHAIR' },
      { affiliationId: 'member-1', roleInCommittee: 'MEMBER' },
      { affiliationId: 'member-2', roleInCommittee: 'MEMBER' },
    ]);
    expect(outcome.approvers).toHaveLength(3);
    expect(outcome.approvers[0]?.via).toContain('chair');
  });

  it('COMMITTEE excludes the applicant from their own committee', () => {
    const outcome = resolveStepApprovers(
      step({ approverResolution: 'COMMITTEE' }),
      facts({ applicantAffiliationId: 'member-1' }),
      [
        { affiliationId: 'chair', roleInCommittee: 'CHAIR' },
        { affiliationId: 'member-1', roleInCommittee: 'MEMBER' },
      ],
    );
    expect(outcome.approvers.map((approver) => approver.affiliationId)).toEqual(['chair']);
  });

  it('COMMITTEE falls back when it has no members', () => {
    expect(resolveStepApprovers(step({ approverResolution: 'COMMITTEE' }), facts(), []).kind).toBe('fallback');
  });
});

describe('evaluateQuorum', () => {
  const members = [
    { affiliationId: 'chair', roleInCommittee: 'CHAIR' as const },
    { affiliationId: 'm1', roleInCommittee: 'MEMBER' as const },
    { affiliationId: 'm2', roleInCommittee: 'MEMBER' as const },
  ];

  it('ANY approves on the first approval', () => {
    expect(evaluateQuorum('ANY', members, [{ affiliationId: 'm1', action: 'APPROVE' }])).toBe('APPROVED');
  });

  it('ANY stays pending while only some have rejected', () => {
    expect(evaluateQuorum('ANY', members, [{ affiliationId: 'm1', action: 'REJECT' }])).toBe('PENDING');
  });

  it('ANY rejects only when everyone has', () => {
    expect(
      evaluateQuorum('ANY', members, [
        { affiliationId: 'chair', action: 'REJECT' },
        { affiliationId: 'm1', action: 'REJECT' },
        { affiliationId: 'm2', action: 'REJECT' },
      ]),
    ).toBe('REJECTED');
  });

  it('MAJORITY needs two of three', () => {
    expect(evaluateQuorum('MAJORITY', members, [{ affiliationId: 'm1', action: 'APPROVE' }])).toBe('PENDING');
    expect(
      evaluateQuorum('MAJORITY', members, [
        { affiliationId: 'm1', action: 'APPROVE' },
        { affiliationId: 'm2', action: 'APPROVE' },
      ]),
    ).toBe('APPROVED');
  });

  it('MAJORITY rejects once a majority is no longer reachable', () => {
    expect(
      evaluateQuorum('MAJORITY', members, [
        { affiliationId: 'm1', action: 'REJECT' },
        { affiliationId: 'm2', action: 'REJECT' },
      ]),
    ).toBe('REJECTED');
  });

  it('ALL needs every member to approve', () => {
    expect(
      evaluateQuorum('ALL', members, [
        { affiliationId: 'chair', action: 'APPROVE' },
        { affiliationId: 'm1', action: 'APPROVE' },
      ]),
    ).toBe('PENDING');
  });

  it('ALL rejects on a single rejection', () => {
    expect(evaluateQuorum('ALL', members, [{ affiliationId: 'm1', action: 'REJECT' }])).toBe('REJECTED');
  });

  it('CHAIR_ONLY ignores everyone but the chair', () => {
    expect(
      evaluateQuorum('CHAIR_ONLY', members, [
        { affiliationId: 'm1', action: 'APPROVE' },
        { affiliationId: 'm2', action: 'APPROVE' },
      ]),
    ).toBe('PENDING');
    expect(evaluateQuorum('CHAIR_ONLY', members, [{ affiliationId: 'chair', action: 'APPROVE' }])).toBe(
      'APPROVED',
    );
  });

  it('an abstention carries no decision', () => {
    expect(evaluateQuorum('ANY', members, [{ affiliationId: 'm1', action: 'ABSTAIN' }])).toBe('PENDING');
  });
});

describe('votesStillNeeded', () => {
  it('reports progress towards each quorum rule', () => {
    expect(votesStillNeeded('ANY', 3, 0)).toBe(1);
    expect(votesStillNeeded('MAJORITY', 3, 1)).toBe(1);
    expect(votesStillNeeded('ALL', 3, 1)).toBe(2);
    expect(votesStillNeeded('CHAIR_ONLY', 3, 0)).toBe(1);
  });

  it('never reports a negative', () => {
    expect(votesStillNeeded('MAJORITY', 3, 5)).toBe(0);
  });
});

describe('stepApplies — ASM-15 routes a sabbatical two ways from one workflow', () => {
  it('applies a step whose condition matches', () => {
    expect(stepApplies({ field: 'externalAssignment', op: 'eq', value: true }, { externalAssignment: true })).toBe(
      true,
    );
  });

  it('skips a step whose condition does not match', () => {
    expect(
      stepApplies({ field: 'externalAssignment', op: 'eq', value: true }, { externalAssignment: false }),
    ).toBe(false);
  });

  it('applies a step with no condition', () => {
    expect(stepApplies(null, {})).toBe(true);
    expect(stepApplies(undefined, {})).toBe(true);
  });

  it('applies a step whose condition is malformed', () => {
    // Skipping a step because its condition would not parse quietly removes an
    // approval nobody intended to remove.
    expect(stepApplies({ nonsense: true }, {})).toBe(true);
    expect(stepApplies('not an object', {})).toBe(true);
  });

  it('supports the comparison operators', () => {
    expect(stepApplies({ field: 'days', op: 'gt', value: 3 }, { days: 5 })).toBe(true);
    expect(stepApplies({ field: 'days', op: 'gt', value: 3 }, { days: 2 })).toBe(false);
    expect(stepApplies({ field: 'type', op: 'in', value: ['SABL', 'STL'] }, { type: 'SABL' })).toBe(true);
    expect(stepApplies({ field: 'bond', op: 'exists' }, { bond: 'doc-1' })).toBe(true);
    expect(stepApplies({ field: 'bond', op: 'exists' }, {})).toBe(false);
  });
});

describe('validateWorkflowSteps', () => {
  it('accepts a numbered chain', () => {
    expect(validateWorkflowSteps([step({ sequence: 1 }), step({ sequence: 2, name: 'Second' })]).ok).toBe(true);
  });

  it('accepts parallel steps sharing a sequence', () => {
    expect(
      validateWorkflowSteps([
        step({ sequence: 1, name: 'A' }),
        step({ sequence: 1, name: 'B' }),
        step({ sequence: 2, name: 'C' }),
      ]).ok,
    ).toBe(true);
  });

  it('rejects an empty workflow', () => {
    expect(validateWorkflowSteps([]).ok).toBe(false);
  });

  it('rejects a chain that does not start at 1', () => {
    expect(validateWorkflowSteps([step({ sequence: 2 })]).ok).toBe(false);
  });

  it('rejects a gap, which would strand a request that advances into it', () => {
    expect(validateWorkflowSteps([step({ sequence: 1 }), step({ sequence: 3, name: 'Third' })]).ok).toBe(false);
  });
});
