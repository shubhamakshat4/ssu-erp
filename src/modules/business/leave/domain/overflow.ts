/**
 * Rules 4 and 5 — what happens when the request outruns the entitlement.
 *
 * Two different overruns, deliberately kept apart. A request can exceed the
 * *stretch* a type permits (three consecutive days of casual leave) while the
 * balance is fine, and it can exhaust the *balance* while well within the
 * stretch. Both end up charging days to something else, but they are different
 * questions and the applicant is told which one bit.
 *
 * Neither function knows that leave without pay exists. The chain arrives as
 * configuration and the last link is whatever the configuration says it is.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */
import type { OverflowBehaviour } from '@/modules/business/leave/domain/leave-type';

export interface ConsecutiveLimitRules {
  readonly maxConsecutiveDays: number | null;
  readonly allowsAuthorityOverride: boolean;
  readonly overflowBehaviour: OverflowBehaviour;
}

export interface ConsecutiveLimitOutcome {
  readonly withinLimit: number;
  readonly beyondLimit: number;
  readonly exceeded: boolean;
  /** What the configuration says happens to the excess. */
  readonly behaviour: OverflowBehaviour;
  /** True where the authority *could* absorb the excess by exercising discretion. */
  readonly overrideAvailable: boolean;
  /** True where they did, so all the days stay on the requested type. */
  readonly overridden: boolean;
  /** True where the excess makes the application refusable outright. */
  readonly blocks: boolean;
}

/**
 * Splits a request at the type's maximum stretch.
 *
 * ASM-08's whole point: without the authority's explicit discretion, days four
 * onward of a casual leave are LWP; with it, all of them are casual leave. The
 * override is a recorded act and never a default, so it arrives as an argument
 * rather than being inferred from anything.
 */
export function applyConsecutiveLimit(
  rules: ConsecutiveLimitRules,
  requestedDays: number,
  options: { readonly authorityOverride?: boolean } = {},
): ConsecutiveLimitOutcome {
  const limit = rules.maxConsecutiveDays;
  const overrideAvailable = rules.allowsAuthorityOverride;
  const overridden = (options.authorityOverride ?? false) && overrideAvailable;

  if (limit === null || requestedDays <= limit) {
    return {
      withinLimit: requestedDays,
      beyondLimit: 0,
      exceeded: false,
      behaviour: rules.overflowBehaviour,
      overrideAvailable,
      overridden: false,
      blocks: false,
    };
  }

  if (overridden) {
    return {
      withinLimit: requestedDays,
      beyondLimit: 0,
      exceeded: true,
      behaviour: rules.overflowBehaviour,
      overrideAvailable,
      overridden: true,
      blocks: false,
    };
  }

  return {
    withinLimit: limit,
    beyondLimit: round(requestedDays - limit),
    exceeded: true,
    behaviour: rules.overflowBehaviour,
    overrideAvailable,
    overridden: false,
    blocks: rules.overflowBehaviour === 'REJECT',
  };
}

/** One link in the fallback chain, with what is left in it. */
export interface OverflowStep {
  readonly code: string;
  /** Null where the type has no balance to exhaust — leave without pay. */
  readonly available: number | null;
}

export interface OverflowSegment {
  readonly code: string;
  readonly days: number;
  /** False for the type actually applied for; true for everything it fell into. */
  readonly isFallback: boolean;
}

export interface OverflowPlan {
  readonly requestedDays: number;
  readonly segments: readonly OverflowSegment[];
  /** Days nothing in the chain could absorb. Non-zero means the plan is not viable. */
  readonly unmetDays: number;
  readonly usesFallback: boolean;
}

/**
 * Spreads a request across the fallback chain.
 *
 * The plan is shown to the applicant *before* they submit — "4 days sick, 2
 * earned, 1 without pay" — because the alternative is an employee who thinks
 * they took a week of sick leave discovering a day of it was unpaid when the
 * payslip arrives.
 *
 * The chain is walked in order and each link takes what it can. A link with a
 * null balance is unlimited and ends the walk.
 */
export function resolveOverflow(requestedDays: number, chain: readonly OverflowStep[]): OverflowPlan {
  const segments: OverflowSegment[] = [];
  let remaining = round(requestedDays);

  for (const [index, step] of chain.entries()) {
    if (remaining <= 0) break;

    const take = step.available === null ? remaining : Math.min(remaining, Math.max(step.available, 0));
    if (take <= 0) continue;

    segments.push({ code: step.code, days: round(take), isFallback: index > 0 });
    remaining = round(remaining - take);
  }

  return {
    requestedDays: round(requestedDays),
    segments,
    unmetDays: round(Math.max(remaining, 0)),
    usesFallback: segments.some((segment) => segment.isFallback),
  };
}

/**
 * Builds the chain from the configuration and the balances.
 *
 * Worth having as a function rather than leaving to each caller, because the
 * obvious hand-rolled version is wrong in a way that hides: a type that draws
 * on no balance needs `available: null` meaning *unlimited*, and the natural
 * `balances.get(code) ?? 0` turns that null into a zero. The chain then ends in
 * a link with nothing in it, and the last day of a request quietly goes
 * unaccounted for instead of being charged as leave without pay.
 *
 * A code with no balance recorded has taken none and none has been credited, so
 * it contributes nothing — which is different from being unlimited.
 */
export function toOverflowChain(
  chain: readonly { readonly code: string; readonly deductsFromBalance: boolean }[],
  balances: ReadonlyMap<string, number>,
): readonly OverflowStep[] {
  return chain.map((link) => ({
    code: link.code,
    available: link.deductsFromBalance ? (balances.get(link.code) ?? 0) : null,
  }));
}

/** One day of the range, with the type it ends up charged to. */
export interface AllocatedDay {
  readonly date: Date;
  readonly dayType: 'FULL' | 'HALF' | 'HOLIDAY_EXCLUDED' | 'WEEKLY_OFF';
  readonly chargedDays: number;
  readonly holidayName: string | null;
  /** Null for a day that costs nothing — a holiday, a weekly off. */
  readonly chargedToCode: string | null;
}

/**
 * Turns the plan into one row per day.
 *
 * The plan says "four days sick, two earned, one without pay". This says *which*
 * days, in order, and that is what makes the whole thing auditable a year later:
 * "why was the last day of my sick leave unpaid" is answered by a row, not by
 * re-running a calculation against balances that have since moved.
 *
 * Days are consumed in date order, which is the only order anyone would expect.
 */
export function allocateDaysToPlan(
  days: readonly {
    readonly date: Date;
    readonly dayType: 'FULL' | 'HALF' | 'HOLIDAY_EXCLUDED' | 'WEEKLY_OFF';
    readonly chargedDays: number;
    readonly holidayName: string | null;
  }[],
  plan: OverflowPlan,
): readonly AllocatedDay[] {
  const remaining = plan.segments.map((segment) => ({ code: segment.code, left: segment.days }));
  let index = 0;

  return days.map((day) => {
    if (day.chargedDays <= 0) return { ...day, chargedToCode: null };

    // Advance past segments that are spent. A day never splits across two
    // types: charging half a day to sick leave and half to LWP would be a row
    // nobody could act on, and the plan is built in whole and half days anyway.
    while (index < remaining.length && (remaining[index]?.left ?? 0) <= 0) index += 1;

    const segment = remaining[index];
    if (segment === undefined) return { ...day, chargedToCode: null };

    segment.left = round(segment.left - day.chargedDays);
    return { ...day, chargedToCode: segment.code };
  });
}

/** "4 days SL, 2 days EL, 1 day LWP" — the sentence the applicant reads. */
export function describeOverflowPlan(plan: OverflowPlan): string {
  if (plan.segments.length === 0) return 'nothing to charge';
  return plan.segments
    .map((segment) => `${String(segment.days)} ${segment.days === 1 ? 'day' : 'days'} ${segment.code}`)
    .join(', ');
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
