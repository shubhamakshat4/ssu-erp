/**
 * Rules 6, 7, 8, 9, 10 — everything that refuses a submission.
 * Rule 17 — the vacation quota, which warns rather than refuses. Policy 3.4(f).
 *
 * Each block carries the clause it comes from, and the tests assert the clause
 * as well as the refusal: a rule that fires for the wrong reason is as wrong as
 * one that does not fire.
 */
import { describe, expect, it } from 'vitest';

import { calculateLeaveDays, type ClassifiedDay } from '@/modules/business/leave/domain/day-count';
import { resolveOverflow } from '@/modules/business/leave/domain/overflow';
import { aLeaveType, day } from '@/modules/business/leave/domain/rules.fixture';
import { checkVacationQuota } from '@/modules/business/leave/domain/vacation-quota';
import {
  abutsOrOverlaps,
  validateApplication,
  type ApplicationInput,
  type ValidationContext,
  type ValidationResult,
} from '@/modules/business/leave/domain/validation';

const today = day('2026-03-01');

const workingDays = (from: string, count: number): ClassifiedDay[] =>
  Array.from({ length: count }, (_, index) => ({
    date: new Date(day(from).getTime() + index * 86_400_000),
    kind: 'FULL' as const,
  }));

function anApplication(overrides: Partial<ApplicationInput> = {}): ApplicationInput {
  return {
    fromDate: day('2026-03-10'),
    toDate: day('2026-03-12'),
    isHalfDay: false,
    reason: 'Family commitment',
    isEmergency: false,
    emergencyReason: null,
    documentId: null,
    relieverAffiliationId: null,
    justification: null,
    authorityOverride: false,
    ...overrides,
  };
}

function aContext(overrides: Partial<ValidationContext> = {}): ValidationContext {
  const calculation = calculateLeaveDays(
    { countsInterveningHolidays: false, allowsHalfDay: false },
    workingDays('2026-03-10', 3),
  );
  return {
    today,
    calculation,
    overflow: resolveOverflow(3, [{ code: 'TEST', available: 10 }]),
    neighbours: [],
    requiresJustification: false,
    ...overrides,
  };
}

const problemFor = (result: ValidationResult, rule: string) =>
  result.problems.find((problem) => problem.rule === rule);

describe('a well-formed application passes', () => {
  it('with no problems and no warnings', () => {
    const result = validateApplication(aLeaveType(), anApplication(), aContext());
    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('and reports every problem at once rather than the first', () => {
    const type = aLeaveType({ requiresDocument: true, requiresReliever: true, minAdvanceNoticeDays: 30 });
    const result = validateApplication(type, anApplication(), aContext());
    expect(result.problems.map((problem) => problem.rule).sort()).toEqual([
      'ADVANCE_NOTICE',
      'DOCUMENT',
      'RELIEVER',
    ]);
  });
});

describe('rule 6 — prohibited combinations (policy 3.4)', () => {
  it('blocks an application that abuts approved leave it may not be combined with', () => {
    const result = validateApplication(
      aLeaveType({ code: 'CASUAL' }),
      anApplication(),
      aContext({
        neighbours: [
          {
            leaveTypeCode: 'SICK',
            fromDate: day('2026-03-13'),
            toDate: day('2026-03-15'),
            combinationAllowed: false,
            note: 'Casual leave may not be combined with sick leave.',
          },
        ],
      }),
    );
    expect(problemFor(result, 'COMBINATION')?.clause).toBe('Policy 3.4');
    expect(problemFor(result, 'COMBINATION')?.message).toContain('sick leave');
  });

  it('allows one that abuts leave it may be combined with', () => {
    const result = validateApplication(
      aLeaveType(),
      anApplication(),
      aContext({
        neighbours: [
          {
            leaveTypeCode: 'EARNED',
            fromDate: day('2026-03-13'),
            toDate: day('2026-03-15'),
            combinationAllowed: true,
            note: null,
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('treats leave that starts the day after another ends as abutting', () => {
    expect(
      abutsOrOverlaps(
        { fromDate: day('2026-03-10'), toDate: day('2026-03-12') },
        { fromDate: day('2026-03-13'), toDate: day('2026-03-15') },
      ),
    ).toBe(true);
  });

  it('and leave two days later as not', () => {
    expect(
      abutsOrOverlaps(
        { fromDate: day('2026-03-10'), toDate: day('2026-03-12') },
        { fromDate: day('2026-03-14'), toDate: day('2026-03-15') },
      ),
    ).toBe(false);
  });

  it('catches an overlap in either direction', () => {
    const a = { fromDate: day('2026-03-10'), toDate: day('2026-03-20') };
    const b = { fromDate: day('2026-03-15'), toDate: day('2026-03-25') };
    expect(abutsOrOverlaps(a, b)).toBe(true);
    expect(abutsOrOverlaps(b, a)).toBe(true);
  });
});

describe('rule 7 — advance notice (policy 3.4)', () => {
  it('blocks an application filed with less notice than the type requires', () => {
    const type = aLeaveType({ name: 'Earned Leave', minAdvanceNoticeDays: 14 });
    const result = validateApplication(type, anApplication(), aContext());
    expect(problemFor(result, 'ADVANCE_NOTICE')?.message).toContain("14 days' notice");
  });

  it('passes where the notice is exactly enough', () => {
    const type = aLeaveType({ minAdvanceNoticeDays: 9 });
    const result = validateApplication(type, anApplication(), aContext());
    expect(result.ok).toBe(true);
  });

  it('lets an emergency through, with a warning rather than a block', () => {
    const type = aLeaveType({ minAdvanceNoticeDays: 14 });
    const result = validateApplication(
      type,
      anApplication({ isEmergency: true, emergencyReason: 'Hospital admission' }),
      aContext(),
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.rule)).toContain('ADVANCE_NOTICE');
  });

  it('but not an emergency with nothing said about it', () => {
    const type = aLeaveType({ minAdvanceNoticeDays: 14 });
    const result = validateApplication(type, anApplication({ isEmergency: true }), aContext());
    expect(problemFor(result, 'ADVANCE_NOTICE')?.message).toContain('what the emergency is');
  });
});

describe('rule 8 — no retrospective filing (policy 3.2)', () => {
  const startedLastWeek = anApplication({ fromDate: day('2026-02-22'), toDate: day('2026-02-24') });

  it('blocks leave applied for after it started', () => {
    const result = validateApplication(aLeaveType(), startedLastWeek, aContext());
    expect(problemFor(result, 'BACKDATED')?.clause).toBe('Policy 3.2');
  });

  it('allows it where the type permits retrospective filing, with a document', () => {
    const sickLike = aLeaveType({ allowsBackdated: true });
    const result = validateApplication(
      sickLike,
      { ...startedLastWeek, documentId: 'doc-1' },
      aContext(),
    );
    expect(result.ok).toBe(true);
  });

  it('and refuses it where the type permits it but no document is attached', () => {
    const sickLike = aLeaveType({ allowsBackdated: true });
    const result = validateApplication(sickLike, startedLastWeek, aContext());
    expect(problemFor(result, 'BACKDATED')?.message).toContain('supporting document');
  });
});

describe('rule 9 — documents (policy 3.4)', () => {
  it('requires one where the type always does', () => {
    const result = validateApplication(aLeaveType({ requiresDocument: true }), anApplication(), aContext());
    expect(problemFor(result, 'DOCUMENT')).toBeDefined();
  });

  it('requires one only beyond the threshold — sick leave past three days', () => {
    const sickLike = aLeaveType({ documentRequiredAfterDays: 3 });

    const threeDays = validateApplication(sickLike, anApplication(), aContext());
    expect(problemFor(threeDays, 'DOCUMENT')).toBeUndefined();

    const fourDays = validateApplication(
      sickLike,
      anApplication({ toDate: day('2026-03-13') }),
      aContext({
        calculation: calculateLeaveDays(
          { countsInterveningHolidays: false, allowsHalfDay: false },
          workingDays('2026-03-10', 4),
        ),
        overflow: resolveOverflow(4, [{ code: 'TEST', available: 10 }]),
      }),
    );
    expect(problemFor(fourDays, 'DOCUMENT')?.message).toContain('beyond 3 days');
  });

  it('is satisfied by an attached document', () => {
    const result = validateApplication(
      aLeaveType({ requiresDocument: true }),
      anApplication({ documentId: 'doc-1' }),
      aContext(),
    );
    expect(result.ok).toBe(true);
  });

  it('requires a bond where the type does', () => {
    const result = validateApplication(aLeaveType({ requiresBond: true }), anApplication(), aContext());
    expect(problemFor(result, 'BOND')).toBeDefined();
  });
});

describe('rule 10 — relievers (policy 3.4)', () => {
  const needsReliever = aLeaveType({ requiresReliever: true });

  it('requires one where the type does', () => {
    const result = validateApplication(needsReliever, anApplication(), aContext());
    expect(problemFor(result, 'RELIEVER')?.message).toContain('reliever');
  });

  it('refuses the applicant as their own reliever', () => {
    const result = validateApplication(
      needsReliever,
      anApplication({ relieverAffiliationId: 'aff-1' }),
      aContext({ reliever: { exists: true, isSelf: true, isActive: true, isOnLeave: false } }),
    );
    expect(problemFor(result, 'RELIEVER')?.message).toContain('your own reliever');
  });

  it('refuses somebody who has left', () => {
    const result = validateApplication(
      needsReliever,
      anApplication({ relieverAffiliationId: 'aff-2' }),
      aContext({ reliever: { exists: true, isSelf: false, isActive: false, isOnLeave: false } }),
    );
    expect(problemFor(result, 'RELIEVER')?.message).toContain('serving employee');
  });

  it('refuses somebody themselves on approved leave for those dates', () => {
    const result = validateApplication(
      needsReliever,
      anApplication({ relieverAffiliationId: 'aff-3' }),
      aContext({ reliever: { exists: true, isSelf: false, isActive: true, isOnLeave: true } }),
    );
    expect(problemFor(result, 'RELIEVER')?.message).toContain('on approved leave');
  });

  it('accepts an active colleague who is available', () => {
    const result = validateApplication(
      needsReliever,
      anApplication({ relieverAffiliationId: 'aff-4' }),
      aContext({ reliever: { exists: true, isSelf: false, isActive: true, isOnLeave: false } }),
    );
    expect(result.ok).toBe(true);
  });

  it('asks for none where the type does not require one', () => {
    expect(validateApplication(aLeaveType(), anApplication(), aContext()).ok).toBe(true);
  });
});

describe('ASM-11 — the other cadre has to say why', () => {
  it('blocks an application from the non-preferred cadre with no justification', () => {
    const result = validateApplication(aLeaveType(), anApplication(), aContext({ requiresJustification: true }));
    expect(problemFor(result, 'JUSTIFICATION')?.clause).toBe('ASM-11');
  });

  it('and lets it through once they have', () => {
    const result = validateApplication(
      aLeaveType(),
      anApplication({ justification: 'Presenting at a national conference' }),
      aContext({ requiresJustification: true }),
    );
    expect(result.ok).toBe(true);
  });
});

describe('rules 4 and 5 surfaced to the applicant', () => {
  it('warns rather than blocks where the excess falls to another type (ASM-08)', () => {
    const casualLike = aLeaveType({
      name: 'Casual Leave',
      maxConsecutiveDays: 3,
      allowsAuthorityOverride: true,
      overflowBehaviour: 'LWP',
    });
    const result = validateApplication(
      casualLike,
      anApplication({ toDate: day('2026-03-14') }),
      aContext({
        calculation: calculateLeaveDays(
          { countsInterveningHolidays: false, allowsHalfDay: false },
          workingDays('2026-03-10', 5),
        ),
        overflow: resolveOverflow(5, [{ code: 'CL', available: 12 }]),
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.map((warning) => warning.rule)).toContain('CONSECUTIVE_LIMIT');
    expect(result.consecutive.beyondLimit).toBe(2);
  });

  it('blocks where the configuration rejects rather than overflows', () => {
    const strict = aLeaveType({ maxConsecutiveDays: 3, overflowBehaviour: 'REJECT' });
    const result = validateApplication(
      strict,
      anApplication({ toDate: day('2026-03-14') }),
      aContext({
        calculation: calculateLeaveDays(
          { countsInterveningHolidays: false, allowsHalfDay: false },
          workingDays('2026-03-10', 5),
        ),
        overflow: resolveOverflow(5, [{ code: 'TEST', available: 12 }]),
      }),
    );
    expect(problemFor(result, 'CONSECUTIVE_LIMIT')?.clause).toBe('ASM-08');
  });

  it('shows the overflow plan as a warning before submission', () => {
    const result = validateApplication(
      aLeaveType(),
      anApplication(),
      aContext({
        overflow: resolveOverflow(3, [
          { code: 'SL', available: 1 },
          { code: 'LWP', available: null },
        ]),
      }),
    );
    expect(result.warnings.find((warning) => warning.rule === 'BALANCE')?.message).toContain('2 days LWP');
  });

  it('blocks where nothing in the chain can absorb the request', () => {
    const result = validateApplication(
      aLeaveType(),
      anApplication(),
      aContext({ overflow: resolveOverflow(3, [{ code: 'SL', available: 1 }]) }),
    );
    expect(problemFor(result, 'BALANCE')?.message).toContain('2 days');
  });
});

describe('rule 17 — the vacation quota warns, never blocks (policy 3.4(f))', () => {
  it('warns where approving would drop the department below the configured share', () => {
    const result = checkVacationQuota({ teachingHeadcount: 10, alreadyAway: 5, wouldAdd: 1 }, 0.5);
    expect(result.belowThreshold).toBe(true);
    expect(result.warning).toContain('You may still approve it');
  });

  it('does not warn where presence stays at the threshold', () => {
    const result = checkVacationQuota({ teachingHeadcount: 10, alreadyAway: 4, wouldAdd: 0 }, 0.5);
    expect(result.presenceRatio).toBe(0.6);
    expect(result.belowThreshold).toBe(false);
    expect(result.warning).toBeNull();
  });

  it('treats exactly the threshold as acceptable', () => {
    const result = checkVacationQuota({ teachingHeadcount: 10, alreadyAway: 4, wouldAdd: 1 }, 0.5);
    expect(result.presenceRatio).toBe(0.5);
    // Half of ten is five present, which is not *below* half.
    expect(result.belowThreshold).toBe(false);
  });

  it('says nothing at all for a type with no presence requirement', () => {
    const result = checkVacationQuota({ teachingHeadcount: 10, alreadyAway: 9, wouldAdd: 1 }, null);
    expect(result.belowThreshold).toBe(false);
    expect(result.warning).toBeNull();
  });

  it('does not divide by an empty department', () => {
    const result = checkVacationQuota({ teachingHeadcount: 0, alreadyAway: 0, wouldAdd: 1 }, 0.5);
    expect(result.presenceRatio).toBe(1);
    expect(result.belowThreshold).toBe(false);
  });
});
