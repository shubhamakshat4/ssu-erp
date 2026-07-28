/**
 * Rule 1 — eligibility. Policy 3.2, 3.4; ASM-10, ASM-11, ASM-16.
 * Rule 18 — notice period. ASM-19.
 *
 * The acceptance criterion is that a probationer sees a visibly shorter list
 * than a confirmed employee, and that it happens without the engine knowing
 * which types those are.
 */
import { describe, expect, it } from 'vitest';

import {
  evaluateEligibility,
  getEligibleLeaveTypes,
  serviceMonths,
  serviceYears,
  type EligibilitySubject,
} from '@/modules/business/leave/domain/eligibility';
import { aLeaveType, anEligibilityRule, day } from '@/modules/business/leave/domain/rules.fixture';

const asOf = day('2026-07-01');

function aPerson(overrides: Partial<EligibilitySubject> = {}): EligibilitySubject {
  return {
    cadre: 'TEACHING',
    employmentCategory: 'REGULAR',
    employmentStatus: 'CONFIRMED',
    gender: 'FEMALE',
    dateOfJoining: day('2015-01-01'),
    ...overrides,
  };
}

describe('service arithmetic', () => {
  it('counts whole months, not started ones', () => {
    expect(serviceMonths(day('2026-01-20'), day('2026-03-10'))).toBe(1);
    expect(serviceMonths(day('2026-01-10'), day('2026-03-10'))).toBe(2);
  });

  it('counts completed years from the date of joining (ASM-04)', () => {
    expect(serviceYears(day('2016-07-02'), day('2026-07-01'))).toBe(9);
    expect(serviceYears(day('2016-07-01'), day('2026-07-01'))).toBe(10);
  });

  it('never reports negative service for someone who has not started', () => {
    expect(serviceMonths(day('2027-01-01'), day('2026-01-01'))).toBe(0);
  });
});

describe('rule 1 — eligibility filters (policy 3.4)', () => {
  it('admits a type with no rules at all', () => {
    const verdicts = evaluateEligibility([aLeaveType()], aPerson(), asOf);
    expect(verdicts[0]?.eligible).toBe(true);
  });

  it('filters by cadre', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ cadres: ['NON_TEACHING'] })] });
    const verdict = evaluateEligibility([type], aPerson({ cadre: 'TEACHING' }), asOf)[0];
    expect(verdict?.eligible).toBe(false);
    expect(verdict?.reasons.join(' ')).toContain('teaching');
  });

  it('filters by employment category', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ employmentCategories: ['REGULAR'] })] });
    expect(
      evaluateEligibility([type], aPerson({ employmentCategory: 'CONSULTANT' }), asOf)[0]?.eligible,
    ).toBe(false);
  });

  it('filters by employment status — ASM-16, earned leave waits for confirmation', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ employmentStatuses: ['CONFIRMED'] })] });
    expect(evaluateEligibility([type], aPerson({ employmentStatus: 'PROBATION' }), asOf)[0]?.eligible).toBe(
      false,
    );
    expect(evaluateEligibility([type], aPerson({ employmentStatus: 'CONFIRMED' }), asOf)[0]?.eligible).toBe(
      true,
    );
  });

  it('filters by length of service, and says how far short they are', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ minServiceMonths: 84 })] });
    const verdict = evaluateEligibility([type], aPerson({ dateOfJoining: day('2024-01-01') }), asOf)[0];
    expect(verdict?.eligible).toBe(false);
    expect(verdict?.reasons.join(' ')).toContain('84 months');
  });

  it('filters by gender', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ gender: 'MALE' })] });
    expect(evaluateEligibility([type], aPerson({ gender: 'FEMALE' }), asOf)[0]?.eligible).toBe(false);
    expect(evaluateEligibility([type], aPerson({ gender: 'MALE' }), asOf)[0]?.eligible).toBe(true);
  });

  it('filters by days worked in the last year, as maternity leave requires', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ requiresMinDaysWorked: 160 })] });
    expect(evaluateEligibility([type], aPerson({ daysWorkedInLastYear: 120 }), asOf)[0]?.eligible).toBe(false);
    expect(evaluateEligibility([type], aPerson({ daysWorkedInLastYear: 200 }), asOf)[0]?.eligible).toBe(true);
  });

  it('refuses a type whose career maximum in days is spent', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ maxInCareer: 1095 })] });
    const verdict = evaluateEligibility(
      [type],
      aPerson({ careerUsage: new Map([['TEST', { days: 1095, events: 3 }]]) }),
      asOf,
    )[0];
    expect(verdict?.eligible).toBe(false);
  });

  it('refuses a type whose career maximum in occurrences is spent — two children, not two days', () => {
    const type = aLeaveType({ eligibility: [anEligibilityRule({ maxEventsInCareer: 2 })] });
    const verdict = evaluateEligibility(
      [type],
      aPerson({ careerUsage: new Map([['TEST', { days: 360, events: 2 }]]) }),
      asOf,
    )[0];
    expect(verdict?.eligible).toBe(false);
    expect(verdict?.reasons.join(' ')).toContain('2 times');
  });

  it('admits where any one rule admits, which is how one type serves two groups', () => {
    // Special casual leave: consultants from engagement, contract staff at eleven months.
    const type = aLeaveType({
      eligibility: [
        anEligibilityRule({ employmentCategories: ['CONSULTANT'] }),
        anEligibilityRule({ employmentCategories: ['CONTRACT'], minServiceMonths: 11 }),
      ],
    });
    const newConsultant = aPerson({ employmentCategory: 'CONSULTANT', dateOfJoining: day('2026-06-01') });
    const newContractor = aPerson({ employmentCategory: 'CONTRACT', dateOfJoining: day('2026-06-01') });
    expect(evaluateEligibility([type], newConsultant, asOf)[0]?.eligible).toBe(true);
    expect(evaluateEligibility([type], newContractor, asOf)[0]?.eligible).toBe(false);
  });

  it('skips a type that is not in use', () => {
    expect(evaluateEligibility([aLeaveType({ status: 'INACTIVE' })], aPerson(), asOf)[0]?.eligible).toBe(false);
  });
});

describe('rule 1 — ASM-11, the preferred cadre', () => {
  const academicLike = aLeaveType({
    eligibility: [anEligibilityRule({ cadres: ['TEACHING'], cadreEnforcement: 'PREFERRED' })],
  });

  it('admits the preferred cadre with no justification', () => {
    const verdict = evaluateEligibility([academicLike], aPerson({ cadre: 'TEACHING' }), asOf)[0];
    expect(verdict?.eligible).toBe(true);
    expect(verdict?.requiresJustification).toBe(false);
  });

  it('admits the other cadre, but asks why', () => {
    const verdict = evaluateEligibility([academicLike], aPerson({ cadre: 'NON_TEACHING' }), asOf)[0];
    expect(verdict?.eligible).toBe(true);
    expect(verdict?.requiresJustification).toBe(true);
  });

  it('refuses the other cadre where the rule is strict', () => {
    const strict = aLeaveType({ eligibility: [anEligibilityRule({ cadres: ['TEACHING'] })] });
    expect(evaluateEligibility([strict], aPerson({ cadre: 'NON_TEACHING' }), asOf)[0]?.eligible).toBe(false);
  });
});

describe('the acceptance criterion: a probationer sees a shorter list', () => {
  // Four types shaped like the seed: two open to probationers, two not.
  const types = [
    aLeaveType({
      id: '1',
      code: 'A',
      eligibility: [anEligibilityRule({ employmentStatuses: ['PROBATION', 'CONFIRMED'] })],
    }),
    aLeaveType({
      id: '2',
      code: 'B',
      eligibility: [anEligibilityRule({ employmentStatuses: ['PROBATION', 'CONFIRMED', 'NOTICE_PERIOD'] })],
    }),
    aLeaveType({ id: '3', code: 'C', eligibility: [anEligibilityRule({ employmentStatuses: ['CONFIRMED'] })] }),
    aLeaveType({
      id: '4',
      code: 'D',
      eligibility: [anEligibilityRule({ employmentStatuses: ['CONFIRMED'], minServiceMonths: 84 })],
    }),
  ];

  it('gives the probationer fewer types than the confirmed employee', () => {
    const probationer = getEligibleLeaveTypes(types, aPerson({ employmentStatus: 'PROBATION' }), asOf);
    const confirmed = getEligibleLeaveTypes(types, aPerson({ employmentStatus: 'CONFIRMED' }), asOf);
    expect(probationer.map((type) => type.code)).toEqual(['A', 'B']);
    expect(confirmed.map((type) => type.code)).toEqual(['A', 'B', 'C', 'D']);
    expect(probationer.length).toBeLessThan(confirmed.length);
  });

  it('rule 18 — during notice period only the type configured for it survives (ASM-19)', () => {
    const onNotice = getEligibleLeaveTypes(types, aPerson({ employmentStatus: 'NOTICE_PERIOD' }), asOf);
    expect(onNotice.map((type) => type.code)).toEqual(['B']);
  });

  it('and does it without the engine naming a single leave type', () => {
    // The same call with the statuses swapped gives the opposite answer, which
    // it could not if the rule were written into the code.
    const swapped = types.map((type) => ({
      ...type,
      eligibility: type.eligibility.map((rule) => ({
        ...rule,
        employmentStatuses: rule.employmentStatuses.includes('PROBATION')
          ? ['CONFIRMED']
          : ['PROBATION', 'CONFIRMED'],
      })),
    }));
    const probationer = getEligibleLeaveTypes(swapped, aPerson({ employmentStatus: 'PROBATION' }), asOf);
    expect(probationer.map((type) => type.code)).toEqual(['C', 'D']);
  });
});
