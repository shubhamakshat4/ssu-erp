/**
 * Rule 4 — the consecutive limit and the authority's discretion. ASM-08.
 * Rule 5 — the balance and the fallback chain. PRD Phase 9 rule 5.
 *
 * The acceptance criterion for rule 5 is a three-way SL → EL → LWP split, so
 * that is the shape most of these tests take.
 */
import { describe, expect, it } from 'vitest';

import {
  allocateDaysToPlan,
  applyConsecutiveLimit,
  describeOverflowPlan,
  resolveOverflow,
  toOverflowChain,
} from '@/modules/business/leave/domain/overflow';

describe('rule 4 — beyond the maximum stretch (ASM-08)', () => {
  const casualLike = { maxConsecutiveDays: 3, allowsAuthorityOverride: true, overflowBehaviour: 'LWP' as const };

  it('leaves a request within the limit alone', () => {
    const outcome = applyConsecutiveLimit(casualLike, 3);
    expect(outcome.exceeded).toBe(false);
    expect(outcome.withinLimit).toBe(3);
    expect(outcome.beyondLimit).toBe(0);
  });

  it('splits a request past the limit, days four onward falling elsewhere', () => {
    const outcome = applyConsecutiveLimit(casualLike, 5);
    expect(outcome.exceeded).toBe(true);
    expect(outcome.withinLimit).toBe(3);
    expect(outcome.beyondLimit).toBe(2);
    expect(outcome.behaviour).toBe('LWP');
  });

  it('offers the authority the discretion rather than taking it', () => {
    const outcome = applyConsecutiveLimit(casualLike, 5);
    expect(outcome.overrideAvailable).toBe(true);
    expect(outcome.overridden).toBe(false);
  });

  it('keeps every day on the requested type once the authority exercises discretion', () => {
    const outcome = applyConsecutiveLimit(casualLike, 5, { authorityOverride: true });
    expect(outcome.overridden).toBe(true);
    expect(outcome.withinLimit).toBe(5);
    expect(outcome.beyondLimit).toBe(0);
  });

  it('ignores an override the type does not offer', () => {
    const outcome = applyConsecutiveLimit(
      { maxConsecutiveDays: 3, allowsAuthorityOverride: false, overflowBehaviour: 'LWP' },
      5,
      { authorityOverride: true },
    );
    expect(outcome.overridden).toBe(false);
    expect(outcome.beyondLimit).toBe(2);
  });

  it('blocks outright where the configuration says reject rather than overflow', () => {
    const outcome = applyConsecutiveLimit(
      { maxConsecutiveDays: 3, allowsAuthorityOverride: false, overflowBehaviour: 'REJECT' },
      5,
    );
    expect(outcome.blocks).toBe(true);
  });

  it('does not block where the configuration allows the excess', () => {
    const outcome = applyConsecutiveLimit(
      { maxConsecutiveDays: 3, allowsAuthorityOverride: false, overflowBehaviour: 'ALLOW' },
      5,
    );
    expect(outcome.blocks).toBe(false);
  });

  it('treats a type with no limit as having nothing to exceed', () => {
    const outcome = applyConsecutiveLimit(
      { maxConsecutiveDays: null, allowsAuthorityOverride: true, overflowBehaviour: 'ALLOW' },
      400,
    );
    expect(outcome.exceeded).toBe(false);
  });

  it('splits at a half day, because half days exist', () => {
    const outcome = applyConsecutiveLimit(casualLike, 3.5);
    expect(outcome.beyondLimit).toBe(0.5);
  });
});

describe('rule 5 — the fallback chain', () => {
  it('charges everything to the first type where the balance covers it', () => {
    const plan = resolveOverflow(4, [
      { code: 'SL', available: 10 },
      { code: 'EL', available: 6 },
      { code: 'LWP', available: null },
    ]);
    expect(plan.segments).toEqual([{ code: 'SL', days: 4, isFallback: false }]);
    expect(plan.usesFallback).toBe(false);
  });

  it('produces the three-way split the acceptance criterion asks for', () => {
    const plan = resolveOverflow(7, [
      { code: 'SL', available: 4 },
      { code: 'EL', available: 2 },
      { code: 'LWP', available: null },
    ]);
    expect(plan.segments).toEqual([
      { code: 'SL', days: 4, isFallback: false },
      { code: 'EL', days: 2, isFallback: true },
      { code: 'LWP', days: 1, isFallback: true },
    ]);
    expect(plan.unmetDays).toBe(0);
  });

  it('says it in the sentence the applicant reads before submitting', () => {
    const plan = resolveOverflow(7, [
      { code: 'SL', available: 4 },
      { code: 'EL', available: 2 },
      { code: 'LWP', available: null },
    ]);
    expect(describeOverflowPlan(plan)).toBe('4 days SL, 2 days EL, 1 day LWP');
  });

  it('skips a link with nothing left rather than emitting a zero-day segment', () => {
    const plan = resolveOverflow(3, [
      { code: 'SL', available: 0 },
      { code: 'EL', available: 3 },
      { code: 'LWP', available: null },
    ]);
    expect(plan.segments).toEqual([{ code: 'EL', days: 3, isFallback: true }]);
  });

  it('reports days nothing in the chain can absorb rather than silently dropping them', () => {
    const plan = resolveOverflow(5, [
      { code: 'SL', available: 1 },
      { code: 'EL', available: 1 },
    ]);
    expect(plan.unmetDays).toBe(3);
  });

  it('treats a negative balance as nothing available, not as debt to be repaid', () => {
    const plan = resolveOverflow(2, [
      { code: 'SL', available: -4 },
      { code: 'LWP', available: null },
    ]);
    expect(plan.segments).toEqual([{ code: 'LWP', days: 2, isFallback: true }]);
  });

  it('splits at a half day', () => {
    const plan = resolveOverflow(2, [
      { code: 'SL', available: 1.5 },
      { code: 'LWP', available: null },
    ]);
    expect(plan.segments).toEqual([
      { code: 'SL', days: 1.5, isFallback: false },
      { code: 'LWP', days: 0.5, isFallback: true },
    ]);
  });

  it('charges nothing for a request of nothing', () => {
    const plan = resolveOverflow(0, [{ code: 'SL', available: 10 }]);
    expect(plan.segments).toEqual([]);
    expect(describeOverflowPlan(plan)).toBe('nothing to charge');
  });
});

describe('toOverflowChain — the step the obvious code gets wrong', () => {
  it('gives a type that draws on no balance an unlimited link, not an empty one', () => {
    const steps = toOverflowChain(
      [
        { code: 'SL', deductsFromBalance: true },
        { code: 'EL', deductsFromBalance: true },
        { code: 'LWP', deductsFromBalance: false },
      ],
      new Map([
        ['SL', 4],
        ['EL', 2],
      ]),
    );
    expect(steps).toEqual([
      { code: 'SL', available: 4 },
      { code: 'EL', available: 2 },
      { code: 'LWP', available: null },
    ]);
  });

  it('so the seventh day is charged rather than silently dropped', () => {
    const steps = toOverflowChain(
      [
        { code: 'SL', deductsFromBalance: true },
        { code: 'EL', deductsFromBalance: true },
        { code: 'LWP', deductsFromBalance: false },
      ],
      new Map([
        ['SL', 4],
        ['EL', 2],
      ]),
    );
    expect(describeOverflowPlan(resolveOverflow(7, steps))).toBe('4 days SL, 2 days EL, 1 day LWP');
  });

  it('treats a deducting type with no recorded balance as empty, which is not the same as unlimited', () => {
    const steps = toOverflowChain([{ code: 'SL', deductsFromBalance: true }], new Map());
    expect(steps).toEqual([{ code: 'SL', available: 0 }]);
    expect(resolveOverflow(2, steps).unmetDays).toBe(2);
  });
});

describe('allocateDaysToPlan — which days, not just how many', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const full = (iso: string) => ({
    date: d(iso),
    dayType: 'FULL' as const,
    chargedDays: 1,
    holidayName: null,
  });

  it('charges the days in order across the plan', () => {
    const plan = resolveOverflow(4, [
      { code: 'SL', available: 2 },
      { code: 'LWP', available: null },
    ]);
    const allocated = allocateDaysToPlan(
      [full('2026-03-02'), full('2026-03-03'), full('2026-03-04'), full('2026-03-05')],
      plan,
    );
    expect(allocated.map((day) => day.chargedToCode)).toEqual(['SL', 'SL', 'LWP', 'LWP']);
  });

  it('leaves a holiday charged to nothing at all', () => {
    const plan = resolveOverflow(2, [{ code: 'CL', available: 10 }]);
    const allocated = allocateDaysToPlan(
      [
        full('2026-03-02'),
        { date: d('2026-03-03'), dayType: 'HOLIDAY_EXCLUDED', chargedDays: 0, holidayName: 'Holi' },
        full('2026-03-04'),
      ],
      plan,
    );
    expect(allocated.map((day) => day.chargedToCode)).toEqual(['CL', null, 'CL']);
    expect(allocated[1]?.holidayName).toBe('Holi');
  });

  it('charges a half day to one type rather than splitting it across two', () => {
    const plan = resolveOverflow(1.5, [
      { code: 'CL', available: 1 },
      { code: 'LWP', available: null },
    ]);
    const allocated = allocateDaysToPlan(
      [full('2026-03-02'), { ...full('2026-03-03'), dayType: 'HALF' as const, chargedDays: 0.5 }],
      plan,
    );
    expect(allocated.map((day) => day.chargedToCode)).toEqual(['CL', 'LWP']);
  });

  it('is the auditable form of the acceptance criterion’s three-way split', () => {
    const plan = resolveOverflow(7, [
      { code: 'SL', available: 4 },
      { code: 'EL', available: 2 },
      { code: 'LWP', available: null },
    ]);
    const days = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08'].map(full);
    expect(allocateDaysToPlan(days, plan).map((day) => day.chargedToCode)).toEqual([
      'SL',
      'SL',
      'SL',
      'SL',
      'EL',
      'EL',
      'LWP',
    ]);
  });
});
