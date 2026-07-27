import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/lib/result';
import {
  latestStatus,
  planAssignmentChange,
  planCategoryChange,
  resolveAssignmentOn,
  resolveStatusOn,
  serviceYearsOn,
  validateAffiliation,
  validateAssignmentPeriods,
  validatePrimaryAffiliation,
  validateStatusPeriod,
  validateStatusTransition,
  walkReportingChain,
  type AffiliationPeriod,
  type AssignmentPeriod,
  type StatusPeriod,
} from '@/modules/platform/affiliation/domain/affiliation';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const affiliation = (overrides: Partial<AffiliationPeriod> = {}): AffiliationPeriod => ({
  id: 'aff-1',
  personId: 'person-1',
  startDate: day('2024-01-01'),
  endDate: null,
  status: 'ACTIVE',
  isPrimary: true,
  employmentCategory: 'REGULAR',
  ...overrides,
});

const assignment = (overrides: Partial<AssignmentPeriod> = {}): AssignmentPeriod => ({
  id: 'asg-1',
  affiliationId: 'aff-1',
  assignmentType: 'PRIMARY',
  orgUnitId: 'unit-management',
  designationId: 'desig-professor',
  effectiveFrom: day('2024-01-01'),
  effectiveTo: null,
  ...overrides,
});

const statusPeriod = (overrides: Partial<StatusPeriod> = {}): StatusPeriod => ({
  id: 'st-1',
  affiliationId: 'aff-1',
  status: 'PROBATION',
  effectiveFrom: day('2024-01-01'),
  effectiveTo: null,
  ...overrides,
});

// ---------------------------------------------------------------------------

describe('validatePrimaryAffiliation — a person may hold several, exactly one primary', () => {
  it('accepts two concurrent affiliations where one is primary', () => {
    const result = validatePrimaryAffiliation([
      affiliation({ id: 'aff-1', isPrimary: true }),
      affiliation({ id: 'aff-2', isPrimary: false, employmentCategory: 'CONSULTANT' }),
    ]);
    expect(result.ok).toBe(true);
  });

  it('rejects two primaries', () => {
    const result = validatePrimaryAffiliation([
      affiliation({ id: 'aff-1', isPrimary: true }),
      affiliation({ id: 'aff-2', isPrimary: true }),
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.RULE_VIOLATION);
  });

  it('rejects a live affiliation set with no primary', () => {
    const result = validatePrimaryAffiliation([affiliation({ isPrimary: false })]);
    expect(result.ok).toBe(false);
  });

  it('ignores separated affiliations, so a closed contract does not compete for the flag', () => {
    const result = validatePrimaryAffiliation([
      affiliation({ id: 'old-contract', isPrimary: true, status: 'SEPARATED' }),
      affiliation({ id: 'new-regular', isPrimary: true, status: 'ACTIVE' }),
    ]);
    expect(result.ok).toBe(true);
  });

  it('accepts a person with no affiliations at all', () => {
    expect(validatePrimaryAffiliation([]).ok).toBe(true);
  });
});

describe('validateAssignmentPeriods — same type must not overlap', () => {
  it('rejects an overlapping primary assignment', () => {
    const result = validateAssignmentPeriods(
      [assignment({ effectiveFrom: day('2024-01-01'), effectiveTo: null })],
      { ...assignment({ id: 'x' }), effectiveFrom: day('2025-06-01'), effectiveTo: null },
      affiliation(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_OVERLAP);
  });

  it('accepts an assignment starting the day after the previous one closes', () => {
    const result = validateAssignmentPeriods(
      [assignment({ effectiveFrom: day('2024-01-01'), effectiveTo: day('2025-05-31') })],
      { ...assignment({ id: 'x' }), effectiveFrom: day('2025-06-01'), effectiveTo: null },
      affiliation(),
    );
    expect(result.ok).toBe(true);
  });

  it('permits an additional charge to run alongside a primary assignment', () => {
    const result = validateAssignmentPeriods(
      [assignment({ assignmentType: 'PRIMARY', effectiveTo: null })],
      {
        ...assignment({ id: 'x', assignmentType: 'ADDITIONAL_CHARGE' }),
        effectiveFrom: day('2025-01-01'),
        effectiveTo: null,
      },
      affiliation(),
    );
    expect(result.ok).toBe(true);
  });

  it('rejects two overlapping additional charges of the same type', () => {
    const result = validateAssignmentPeriods(
      [assignment({ assignmentType: 'ADDITIONAL_CHARGE', effectiveFrom: day('2025-01-01') })],
      {
        ...assignment({ id: 'x', assignmentType: 'ADDITIONAL_CHARGE' }),
        effectiveFrom: day('2025-03-01'),
        effectiveTo: null,
      },
      affiliation(),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects an assignment that starts before the affiliation did', () => {
    const result = validateAssignmentPeriods(
      [],
      { ...assignment({ id: 'x' }), effectiveFrom: day('2023-06-01'), effectiveTo: null },
      affiliation({ startDate: day('2024-01-01') }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_INVALID);
  });

  it('rejects an assignment left open past the end of a fixed-term affiliation', () => {
    const result = validateAssignmentPeriods(
      [],
      { ...assignment({ id: 'x' }), effectiveFrom: day('2024-01-01'), effectiveTo: null },
      affiliation({ startDate: day('2024-01-01'), endDate: day('2024-12-31') }),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects a period that ends before it begins', () => {
    const result = validateAssignmentPeriods(
      [],
      { ...assignment({ id: 'x' }), effectiveFrom: day('2024-06-01'), effectiveTo: day('2024-01-01') },
      affiliation(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_INVALID);
  });
});

describe('planAssignmentChange — a transfer never edits the previous row', () => {
  it('closes the open assignment the day before the new one starts', () => {
    const result = planAssignmentChange(
      [assignment({ id: 'asg-old', effectiveFrom: day('2024-01-01'), effectiveTo: null })],
      'PRIMARY',
      day('2026-04-01'),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.closeAssignmentId).toBe('asg-old');
    expect(result.data.closeOn?.toISOString()).toBe('2026-03-31T00:00:00.000Z');
    expect(result.data.effectiveFrom.toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });

  it('closes nothing when there is no open assignment yet', () => {
    const result = planAssignmentChange([], 'PRIMARY', day('2026-04-01'));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.closeAssignmentId).toBeNull();
  });

  it('rejects a transfer dated on or before the current assignment began', () => {
    const result = planAssignmentChange(
      [assignment({ effectiveFrom: day('2026-04-01') })],
      'PRIMARY',
      day('2026-04-01'),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_INVALID);
  });

  it('refuses to plan when the history already holds two open assignments of one type', () => {
    const result = planAssignmentChange(
      [assignment({ id: 'a' }), assignment({ id: 'b' })],
      'PRIMARY',
      day('2026-04-01'),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_OVERLAP);
  });
});

describe('resolveAssignmentOn — a past date returns the historical department', () => {
  const history: AssignmentPeriod[] = [
    assignment({ id: 'a', orgUnitId: 'management', effectiveFrom: day('2024-01-01'), effectiveTo: day('2025-03-31') }),
    assignment({ id: 'b', orgUnitId: 'commerce', effectiveFrom: day('2025-04-01'), effectiveTo: null }),
  ];

  it('returns the department that was true then, not the one true now', () => {
    expect(resolveAssignmentOn(history, day('2024-09-15'))?.orgUnitId).toBe('management');
    expect(resolveAssignmentOn(history, day('2026-01-01'))?.orgUnitId).toBe('commerce');
  });

  it('returns the department on the closing day itself', () => {
    expect(resolveAssignmentOn(history, day('2025-03-31'))?.orgUnitId).toBe('management');
    expect(resolveAssignmentOn(history, day('2025-04-01'))?.orgUnitId).toBe('commerce');
  });

  it('returns null before the first assignment began', () => {
    expect(resolveAssignmentOn(history, day('2023-12-31'))).toBeNull();
  });

  it('resolves each assignment type independently', () => {
    const mixed = [
      ...history,
      assignment({ id: 'c', assignmentType: 'ADDITIONAL_CHARGE', orgUnitId: 'library', effectiveFrom: day('2025-01-01') }),
    ];
    expect(resolveAssignmentOn(mixed, day('2025-06-01'), 'PRIMARY')?.orgUnitId).toBe('commerce');
    expect(resolveAssignmentOn(mixed, day('2025-06-01'), 'ADDITIONAL_CHARGE')?.orgUnitId).toBe('library');
  });
});

describe('validateStatusTransition', () => {
  it('allows probation to confirmation', () => {
    expect(validateStatusTransition('PROBATION', 'CONFIRMED').ok).toBe(true);
  });

  it('allows probation to be extended once, then confirmed (ASM-16)', () => {
    expect(validateStatusTransition('PROBATION', 'PROBATION_EXTENDED').ok).toBe(true);
    expect(validateStatusTransition('PROBATION_EXTENDED', 'CONFIRMED').ok).toBe(true);
  });

  it('refuses to reopen a separated affiliation', () => {
    const result = validateStatusTransition('SEPARATED', 'CONFIRMED');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.INVALID_STATE_TRANSITION);
  });

  it('refuses to send a confirmed employee back to probation', () => {
    expect(validateStatusTransition('CONFIRMED', 'PROBATION').ok).toBe(false);
  });

  it('refuses a transition to the status already held', () => {
    expect(validateStatusTransition('CONFIRMED', 'CONFIRMED').ok).toBe(false);
  });

  it('accepts any opening status, because a migrated employee may join already confirmed', () => {
    expect(validateStatusTransition(null, 'CONFIRMED').ok).toBe(true);
    expect(validateStatusTransition(null, 'PROBATION').ok).toBe(true);
  });

  it('allows suspension to be lifted back to the previous state', () => {
    expect(validateStatusTransition('CONFIRMED', 'SUSPENDED').ok).toBe(true);
    expect(validateStatusTransition('SUSPENDED', 'CONFIRMED').ok).toBe(true);
  });
});

describe('resolveStatusOn — employment status drives leave eligibility', () => {
  const history: StatusPeriod[] = [
    statusPeriod({ id: 'p', status: 'PROBATION', effectiveFrom: day('2026-01-01'), effectiveTo: day('2026-06-30') }),
    statusPeriod({ id: 'c', status: 'CONFIRMED', effectiveFrom: day('2026-07-01'), effectiveTo: null }),
  ];

  it('reports probation before confirmation and confirmed after', () => {
    expect(resolveStatusOn(history, day('2026-05-01'))?.status).toBe('PROBATION');
    expect(resolveStatusOn(history, day('2026-07-01'))?.status).toBe('CONFIRMED');
  });

  it('reports probation on the last day of probation, not confirmed', () => {
    expect(resolveStatusOn(history, day('2026-06-30'))?.status).toBe('PROBATION');
  });
});

describe('validateStatusPeriod', () => {
  it('rejects a status starting before the affiliation did', () => {
    const result = validateStatusPeriod([], day('2023-01-01'), affiliation({ startDate: day('2024-01-01') }));
    expect(result.ok).toBe(false);
  });

  it('rejects a status dated on or before the current one began', () => {
    const result = validateStatusPeriod(
      [statusPeriod({ effectiveFrom: day('2026-01-01') })],
      day('2026-01-01'),
      affiliation(),
    );
    expect(result.ok).toBe(false);
  });

  it('accepts a status taking effect after the current one', () => {
    const result = validateStatusPeriod(
      [statusPeriod({ effectiveFrom: day('2026-01-01') })],
      day('2026-07-01'),
      affiliation(),
    );
    expect(result.ok).toBe(true);
  });
});

describe('latestStatus', () => {
  it('picks the most recent period regardless of input order', () => {
    const found = latestStatus([
      statusPeriod({ id: 'later', effectiveFrom: day('2026-07-01') }),
      statusPeriod({ id: 'earlier', effectiveFrom: day('2026-01-01') }),
    ]);
    expect(found?.id).toBe('later');
  });

  it('returns null for an empty history', () => {
    expect(latestStatus([])).toBeNull();
  });
});

describe('planCategoryChange — one person, two category periods', () => {
  it('closes the contract the day before the regular period begins', () => {
    const result = planCategoryChange(
      affiliation({ employmentCategory: 'CONTRACT', startDate: day('2024-01-01') }),
      'REGULAR',
      day('2026-08-01'),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.closeAffiliationId).toBe('aff-1');
    expect(result.data.closeOn.toISOString()).toBe('2026-07-31T00:00:00.000Z');
    expect(result.data.newStartDate.toISOString()).toBe('2026-08-01T00:00:00.000Z');
  });

  it('refuses a change to the category already held', () => {
    const result = planCategoryChange(affiliation({ employmentCategory: 'REGULAR' }), 'REGULAR', day('2026-08-01'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.INVALID_STATE_TRANSITION);
  });

  it('refuses to convert a separated affiliation', () => {
    const result = planCategoryChange(
      affiliation({ employmentCategory: 'CONTRACT', status: 'SEPARATED' }),
      'REGULAR',
      day('2026-08-01'),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses a change dated on or before the affiliation began', () => {
    const result = planCategoryChange(
      affiliation({ employmentCategory: 'CONTRACT', startDate: day('2026-08-01') }),
      'REGULAR',
      day('2026-08-01'),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.PERIOD_INVALID);
  });

  it('leaves no gap between the two periods', () => {
    const result = planCategoryChange(
      affiliation({ employmentCategory: 'CONTRACT' }),
      'REGULAR',
      day('2026-08-01'),
    );
    if (!result.ok) throw new Error('expected a plan');
    const gapDays = (result.data.newStartDate.getTime() - result.data.closeOn.getTime()) / 86_400_000;
    expect(gapDays).toBe(1);
  });
});

describe('walkReportingChain', () => {
  const chainOf = (links: Record<string, string | null>) => (id: string) => links[id] ?? null;

  it('walks from an employee up to the top of the chain', () => {
    const result = walkReportingChain(
      'assistant',
      chainOf({ assistant: 'hod', hod: 'dean', dean: 'vc', vc: null }),
    );
    expect(result.chain).toEqual(['hod', 'dean', 'vc']);
    expect(result.truncatedByCycle).toBe(false);
  });

  it('returns an empty chain for someone who reports to nobody', () => {
    expect(walkReportingChain('vc', chainOf({ vc: null })).chain).toEqual([]);
  });

  it('stops at a cycle rather than looping forever', () => {
    // Two heads of department recorded as reporting to each other is not
    // hypothetical; an approval router following this would hang.
    const result = walkReportingChain('a', chainOf({ a: 'b', b: 'c', c: 'a' }));
    expect(result.truncatedByCycle).toBe(true);
    expect(result.chain).toEqual(['b', 'c']);
  });

  it('stops at a cycle that points straight back at the starting affiliation', () => {
    const result = walkReportingChain('a', chainOf({ a: 'b', b: 'a' }));
    expect(result.truncatedByCycle).toBe(true);
    expect(result.chain).toEqual(['b']);
  });

  it('stops at the depth limit', () => {
    const links: Record<string, string | null> = {};
    for (let i = 0; i < 50; i += 1) links[`n${i}`] = `n${i + 1}`;
    const result = walkReportingChain('n0', chainOf(links), 5);
    expect(result.truncatedByDepth).toBe(true);
    expect(result.chain).toHaveLength(5);
  });
});

describe('validateAffiliation', () => {
  it('requires an end date on a guest engagement', () => {
    const result = validateAffiliation({
      startDate: day('2026-01-01'),
      endDate: null,
      type: 'GUEST_ENGAGEMENT',
      employmentCategory: 'GUEST_FACULTY',
      cadre: 'TEACHING',
    });
    expect(result.ok).toBe(false);
  });

  it('requires an end date on a consultancy', () => {
    const result = validateAffiliation({
      startDate: day('2026-01-01'),
      endDate: null,
      type: 'CONTRACT',
      employmentCategory: 'CONSULTANT',
      cadre: 'NON_TEACHING',
    });
    expect(result.ok).toBe(false);
  });

  it('accepts an open-ended regular employment', () => {
    const result = validateAffiliation({
      startDate: day('2026-01-01'),
      endDate: null,
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
    });
    expect(result.ok).toBe(true);
  });

  it('rejects an end date before the start date', () => {
    const result = validateAffiliation({
      startDate: day('2026-06-01'),
      endDate: day('2026-01-01'),
      type: 'EMPLOYMENT',
      employmentCategory: 'REGULAR',
      cadre: 'TEACHING',
    });
    expect(result.ok).toBe(false);
  });
});

describe('serviceYearsOn', () => {
  it('counts whole years only', () => {
    expect(serviceYearsOn({ startDate: day('2016-04-01') }, day('2026-03-31'))).toBe(9);
    expect(serviceYearsOn({ startDate: day('2016-04-01') }, day('2026-04-01'))).toBe(10);
  });

  it('never returns a negative for a future start date', () => {
    expect(serviceYearsOn({ startDate: day('2030-01-01') }, day('2026-01-01'))).toBe(0);
  });
});
