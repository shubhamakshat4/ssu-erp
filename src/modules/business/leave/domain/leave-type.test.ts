import { describe, expect, it } from 'vitest';

import {
  admitsCadre,
  isSelfPair,
  orderPair,
  resolveFallbackChain,
  validateLeaveTypeConfig,
  type LeaveTypeConfig,
} from '@/modules/business/leave/domain/leave-type';

type ValidatableConfig = Parameters<typeof validateLeaveTypeConfig>[0];

/**
 * A structurally valid type with no policy in it.
 *
 * Deliberately not casual leave or earned leave: a fixture that mirrored a real
 * type would quietly become a second copy of the policy, and the point of these
 * tests is that the domain holds none.
 */
function config(overrides: Partial<ValidatableConfig> = {}): ValidatableConfig {
  return {
    code: 'TEST',
    entitlementDays: 5,
    entitlementSource: 'FIXED',
    creditMethod: 'ANNUAL_UPFRONT',
    accrualDivisorByCadre: null,
    prorateOnJoining: false,
    prorationMethod: 'NONE',
    maxConsecutiveDays: null,
    overflowBehaviour: 'ALLOW',
    carryForward: false,
    maxAccumulation: null,
    lapseOn: 'YEAR_END',
    lapseAfterDays: null,
    encashable: false,
    encashmentMinServiceYears: null,
    documentRequiredAfterDays: null,
    minAdvanceNoticeDays: null,
    fallbackLeaveTypeCode: null,
    ...overrides,
  };
}

const fields = (problems: { field: string }[]): string[] => problems.map((problem) => problem.field);

describe('validateLeaveTypeConfig', () => {
  it('accepts a structurally sound type', () => {
    expect(validateLeaveTypeConfig(config())).toEqual([]);
  });

  it('requires a number of days for a fixed entitlement', () => {
    expect(fields(validateLeaveTypeConfig(config({ entitlementDays: null })))).toContain('entitlementDays');
  });

  it('requires a divisor for an accrued entitlement', () => {
    const problems = validateLeaveTypeConfig(
      config({ entitlementSource: 'ACCRUAL', creditMethod: 'MONTHLY_ACCRUAL', entitlementDays: null }),
    );
    expect(fields(problems)).toContain('accrualDivisorByCadre');
  });

  it('rejects a divisor of zero, which would divide by nothing', () => {
    const problems = validateLeaveTypeConfig(
      config({
        entitlementSource: 'ACCRUAL',
        creditMethod: 'MONTHLY_ACCRUAL',
        entitlementDays: null,
        accrualDivisorByCadre: { TEACHING: 0 },
      }),
    );
    expect(fields(problems)).toContain('accrualDivisorByCadre');
  });

  it('accepts a well-formed accrual', () => {
    const problems = validateLeaveTypeConfig(
      config({
        entitlementSource: 'ACCRUAL',
        creditMethod: 'MONTHLY_ACCRUAL',
        entitlementDays: null,
        accrualDivisorByCadre: { TEACHING: 30, NON_TEACHING: 11 },
      }),
    );
    expect(problems).toEqual([]);
  });

  it('rejects monthly accrual on a type whose entitlement is not accrued', () => {
    expect(fields(validateLeaveTypeConfig(config({ creditMethod: 'MONTHLY_ACCRUAL' })))).toContain(
      'creditMethod',
    );
  });

  it('requires a proration method where the type pro-rates on joining', () => {
    expect(fields(validateLeaveTypeConfig(config({ prorateOnJoining: true })))).toContain('prorationMethod');
  });

  it('rejects an overflow behaviour with no limit to overflow past', () => {
    const problems = validateLeaveTypeConfig(config({ overflowBehaviour: 'LWP', maxConsecutiveDays: null }));
    expect(fields(problems)).toContain('overflowBehaviour');
  });

  it('accepts an overflow behaviour paired with a limit', () => {
    expect(validateLeaveTypeConfig(config({ overflowBehaviour: 'LWP', maxConsecutiveDays: 3 }))).toEqual([]);
  });

  it('rejects a limit of zero days', () => {
    expect(fields(validateLeaveTypeConfig(config({ maxConsecutiveDays: 0 })))).toContain(
      'maxConsecutiveDays',
    );
  });

  it('rejects a type that both carries forward and lapses at year end', () => {
    const problems = validateLeaveTypeConfig(config({ carryForward: true, lapseOn: 'YEAR_END' }));
    expect(fields(problems)).toContain('lapseOn');
  });

  it('requires a period where the type lapses after a fixed number of days', () => {
    const problems = validateLeaveTypeConfig(config({ lapseOn: 'FIXED_DAYS', lapseAfterDays: null }));
    expect(fields(problems)).toContain('lapseAfterDays');
  });

  it('requires a service threshold on an encashable type', () => {
    expect(fields(validateLeaveTypeConfig(config({ encashable: true })))).toContain(
      'encashmentMinServiceYears',
    );
  });

  it('rejects a type that falls back to itself', () => {
    const problems = validateLeaveTypeConfig(config({ code: 'X', fallbackLeaveTypeCode: 'X' }));
    expect(fields(problems)).toContain('fallbackLeaveTypeCode');
  });

  it('reports every problem at once rather than the first', () => {
    const problems = validateLeaveTypeConfig(
      config({ entitlementDays: null, prorateOnJoining: true, encashable: true }),
    );
    expect(fields(problems)).toEqual(
      expect.arrayContaining(['entitlementDays', 'prorationMethod', 'encashmentMinServiceYears']),
    );
  });
});

describe('resolveFallbackChain', () => {
  it('walks the chain to its end', () => {
    const fallbacks = new Map([
      ['A', 'B'],
      ['B', 'C'],
      ['C', null],
    ]);
    expect(resolveFallbackChain('A', fallbacks)).toEqual({ chain: ['A', 'B', 'C'], cycle: false });
  });

  it('returns a single-element chain where nothing follows', () => {
    expect(resolveFallbackChain('A', new Map([['A', null]]))).toEqual({ chain: ['A'], cycle: false });
  });

  it('treats a type absent from the map as the end of the chain', () => {
    expect(resolveFallbackChain('A', new Map())).toEqual({ chain: ['A'], cycle: false });
  });

  it('reports a cycle instead of looping forever', () => {
    const fallbacks = new Map([
      ['A', 'B'],
      ['B', 'A'],
    ]);
    expect(resolveFallbackChain('A', fallbacks)).toEqual({ chain: ['A', 'B'], cycle: true });
  });

  it('reports a cycle that closes later in the chain', () => {
    const fallbacks = new Map([
      ['A', 'B'],
      ['B', 'C'],
      ['C', 'B'],
    ]);
    expect(resolveFallbackChain('A', fallbacks).cycle).toBe(true);
  });
});

describe('orderPair', () => {
  it('gives the same answer whichever way round it is asked', () => {
    expect(orderPair('b', 'a')).toEqual(orderPair('a', 'b'));
  });

  it('orders ascending', () => {
    expect(orderPair('b', 'a')).toEqual(['a', 'b']);
  });

  it('recognises a type paired with itself', () => {
    expect(isSelfPair('a', 'a')).toBe(true);
    expect(isSelfPair('a', 'b')).toBe(false);
  });
});

describe('admitsCadre', () => {
  const rule = (cadres: string[], enforcement: 'STRICT' | 'PREFERRED') => ({
    cadres,
    cadreEnforcement: enforcement as LeaveTypeConfig['eligibility'][number]['cadreEnforcement'],
  });

  it('admits the listed cadre without a justification', () => {
    expect(admitsCadre(rule(['TEACHING'], 'STRICT'), 'TEACHING')).toEqual({
      admitted: true,
      requiresJustification: false,
    });
  });

  it('admits any cadre where the list is empty', () => {
    expect(admitsCadre(rule([], 'STRICT'), 'NON_TEACHING').admitted).toBe(true);
  });

  it('refuses another cadre under a strict rule', () => {
    expect(admitsCadre(rule(['TEACHING'], 'STRICT'), 'NON_TEACHING').admitted).toBe(false);
  });

  it('admits another cadre under a preferred rule, with a justification (ASM-11)', () => {
    expect(admitsCadre(rule(['TEACHING'], 'PREFERRED'), 'NON_TEACHING')).toEqual({
      admitted: true,
      requiresJustification: true,
    });
  });
});
