/**
 * The shape of leave configuration, and the rules about that shape.
 *
 * Nothing here knows that casual leave stops at three days or that earned leave
 * counts intervening holidays. Those are rows in `leave_type`, seeded from
 * prisma/seed/data/leave-types.json and edited in the configuration screens.
 * What this file holds is the vocabulary the rows are written in, and the
 * consistency checks that stop a row being saved in a state the rules engine
 * cannot act on — an accrual type with no divisor, a lapse-after-days rule with
 * no number of days.
 *
 * CLAUDE.md guardrail 7: no hardcoded leave rules. The distinction that matters
 * is between a *policy* value ("twelve days of casual leave") and a
 * *structural* one ("a fixed entitlement needs a number"). The first is data.
 * The second is what makes the first meaningful.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */

export const ENTITLEMENT_SOURCES = [
  'FIXED',
  'ACCRUAL',
  'COMMITTEE',
  'EARNED_FROM_ATTENDANCE',
  'UNLIMITED',
] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];

export const CREDIT_METHODS = ['ANNUAL_UPFRONT', 'MONTHLY_ACCRUAL', 'PER_EVENT', 'NONE'] as const;
export type CreditMethod = (typeof CREDIT_METHODS)[number];

export const OVERFLOW_BEHAVIOURS = ['LWP', 'REJECT', 'ALLOW'] as const;
export type OverflowBehaviour = (typeof OVERFLOW_BEHAVIOURS)[number];

export const LAPSE_RULES = ['YEAR_END', 'FIXED_DAYS', 'NEVER'] as const;
export type LapseRule = (typeof LAPSE_RULES)[number];

export const PRORATION_METHODS = ['MONTHLY_HALF_DAY_GRANULARITY', 'NONE'] as const;
export type ProrationMethod = (typeof PRORATION_METHODS)[number];

export const CADRE_ENFORCEMENTS = ['STRICT', 'PREFERRED'] as const;
export type CadreEnforcement = (typeof CADRE_ENFORCEMENTS)[number];

export const LEAVE_TYPE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type LeaveTypeStatus = (typeof LEAVE_TYPE_STATUSES)[number];

/** One eligibility rule. A person is eligible if any rule for the type admits them. */
export interface LeaveEligibilityRule {
  readonly id: string;
  /** Empty means "any". */
  readonly cadres: readonly string[];
  readonly cadreEnforcement: CadreEnforcement;
  readonly employmentCategories: readonly string[];
  readonly employmentStatuses: readonly string[];
  readonly minServiceMonths: number | null;
  readonly gender: string | null;
  /** Career maximum in days. */
  readonly maxInCareer: number | null;
  /** Career maximum in occurrences — two children, not two days. */
  readonly maxEventsInCareer: number | null;
  readonly maxPerEvent: number | null;
  readonly requiresMinDaysWorked: number | null;
  readonly note: string | null;
}

export interface LeaveTypeConfig {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly shortName: string;
  readonly sortOrder: number;
  readonly status: LeaveTypeStatus;
  /** Groups sub-types the policy names as one, such as official duty leave. */
  readonly familyCode: string | null;

  readonly entitlementDays: number | null;
  readonly entitlementSource: EntitlementSource;
  readonly creditMethod: CreditMethod;
  readonly accrualDivisorByCadre: Readonly<Record<string, number>> | null;
  readonly prorateOnJoining: boolean;
  readonly prorationMethod: ProrationMethod;

  readonly countsInterveningHolidays: boolean;
  readonly allowsPrefixSuffixHolidays: boolean;

  readonly maxConsecutiveDays: number | null;
  readonly allowsAuthorityOverride: boolean;
  readonly overflowBehaviour: OverflowBehaviour;

  readonly carryForward: boolean;
  readonly maxAccumulation: number | null;
  readonly lapseOn: LapseRule;
  readonly lapseAfterDays: number | null;

  readonly encashable: boolean;
  readonly encashmentMinServiceYears: number | null;
  readonly encashableAccruedFrom: Date | null;

  readonly allowsHalfDay: boolean;
  readonly isPaid: boolean;
  readonly deductsFromBalance: boolean;

  readonly requiresDocument: boolean;
  readonly documentRequiredAfterDays: number | null;

  readonly requiresReliever: boolean;
  readonly minAdvanceNoticeDays: number | null;
  readonly allowsBackdated: boolean;
  readonly requiresBond: boolean;

  readonly fallbackLeaveTypeCode: string | null;
  readonly approvalWorkflowCode: string | null;
  /** The share of teaching staff a department must keep present (policy 3.4(f)). */
  readonly minPresenceRatio: number | null;

  readonly eligibility: readonly LeaveEligibilityRule[];
}

export interface ConfigProblem {
  readonly field: string;
  readonly message: string;
}

/**
 * Checks a leave type is internally consistent.
 *
 * Every problem is returned rather than the first, because these are edited in
 * a form and an editor who fixes one field only to be told about the next has
 * been given a worse experience than one told everything at once.
 */
export function validateLeaveTypeConfig(
  config: Pick<
    LeaveTypeConfig,
    | 'code'
    | 'entitlementDays'
    | 'entitlementSource'
    | 'creditMethod'
    | 'accrualDivisorByCadre'
    | 'prorateOnJoining'
    | 'prorationMethod'
    | 'maxConsecutiveDays'
    | 'overflowBehaviour'
    | 'carryForward'
    | 'maxAccumulation'
    | 'lapseOn'
    | 'lapseAfterDays'
    | 'encashable'
    | 'encashmentMinServiceYears'
    | 'documentRequiredAfterDays'
    | 'minAdvanceNoticeDays'
    | 'fallbackLeaveTypeCode'
  >,
): ConfigProblem[] {
  const problems: ConfigProblem[] = [];
  const at = (field: string, message: string): void => {
    problems.push({ field, message });
  };

  if (config.entitlementSource === 'FIXED' && config.entitlementDays === null) {
    at('entitlementDays', 'a fixed entitlement needs a number of days');
  }

  if (config.entitlementSource === 'ACCRUAL') {
    const divisors = config.accrualDivisorByCadre;
    if (divisors === null || Object.keys(divisors).length === 0) {
      at('accrualDivisorByCadre', 'an accrued entitlement needs a divisor for each cadre');
    } else {
      for (const [cadre, divisor] of Object.entries(divisors)) {
        if (!Number.isFinite(divisor) || divisor <= 0) {
          at('accrualDivisorByCadre', `the divisor for ${cadre} must be greater than zero`);
        }
      }
    }
  }

  if (config.creditMethod === 'MONTHLY_ACCRUAL' && config.entitlementSource !== 'ACCRUAL') {
    at('creditMethod', 'monthly accrual only makes sense where the entitlement is accrued');
  }

  if (config.prorateOnJoining && config.prorationMethod === 'NONE') {
    at('prorationMethod', 'pro-rating on joining needs a method');
  }

  if (config.maxConsecutiveDays !== null && config.maxConsecutiveDays <= 0) {
    at('maxConsecutiveDays', 'must be at least one day');
  }

  // An overflow behaviour with nothing to overflow past is inert, and inert
  // configuration is the kind that gets discovered during a demo.
  if (config.overflowBehaviour !== 'ALLOW' && config.maxConsecutiveDays === null) {
    at('overflowBehaviour', 'has no effect without a maximum consecutive days');
  }

  if (config.carryForward && config.lapseOn === 'YEAR_END') {
    at('lapseOn', 'a type that carries forward cannot also lapse at year end');
  }

  if (config.lapseOn === 'FIXED_DAYS' && (config.lapseAfterDays === null || config.lapseAfterDays <= 0)) {
    at('lapseAfterDays', 'lapsing after a fixed period needs a number of days');
  }

  if (config.maxAccumulation !== null && config.maxAccumulation <= 0) {
    at('maxAccumulation', 'must be greater than zero');
  }

  if (config.encashable && config.encashmentMinServiceYears === null) {
    at('encashmentMinServiceYears', 'an encashable type needs a minimum service period');
  }

  if (config.documentRequiredAfterDays !== null && config.documentRequiredAfterDays < 0) {
    at('documentRequiredAfterDays', 'cannot be negative');
  }

  if (config.minAdvanceNoticeDays !== null && config.minAdvanceNoticeDays < 0) {
    at('minAdvanceNoticeDays', 'cannot be negative');
  }

  if (config.fallbackLeaveTypeCode === config.code) {
    at('fallbackLeaveTypeCode', 'a type cannot fall back to itself');
  }

  return problems;
}

/**
 * The ordered chain a type falls back through when its balance runs out.
 *
 * Sick leave falls back to earned leave, earned leave to leave without pay, and
 * leave without pay to nothing. Returning the chain rather than naming its end
 * is what keeps `LWP` out of TypeScript: the rules engine walks whatever the
 * configuration says.
 *
 * A cycle is a configuration error, not an infinite loop — SL → EL → SL would
 * otherwise hang the request that discovered it.
 */
export function resolveFallbackChain(
  startCode: string,
  fallbackByCode: ReadonlyMap<string, string | null>,
): { readonly chain: readonly string[]; readonly cycle: boolean } {
  const chain: string[] = [startCode];
  const seen = new Set([startCode]);

  let current = startCode;
  for (;;) {
    const next = fallbackByCode.get(current) ?? null;
    if (next === null) return { chain, cycle: false };
    if (seen.has(next)) return { chain, cycle: true };
    chain.push(next);
    seen.add(next);
    current = next;
  }
}

/**
 * Orders a pair of ids the one way the combination matrix stores them.
 *
 * The matrix is symmetric by construction rather than by convention: one row
 * per unordered pair, always ascending. Storing both directions would let CL+SL
 * and SL+CL disagree, and the row that answered would depend on which way the
 * caller happened to ask.
 */
export function orderPair(aId: string, bId: string): readonly [string, string] {
  return aId < bId ? [aId, bId] : [bId, aId];
}

/** True where the pair is the same type twice — never a combination. */
export function isSelfPair(aId: string, bId: string): boolean {
  return aId === bId;
}

/**
 * Whether an eligibility rule's cadre list admits a cadre, and on what terms.
 *
 * ASM-11: academic leave prefers teaching staff and on-duty prefers
 * non-teaching, but a non-teaching employee attending a conference must be able
 * to apply for something. PREFERRED admits the other cadre and says so, and the
 * application screen turns that into a mandatory justification.
 */
export function admitsCadre(
  rule: Pick<LeaveEligibilityRule, 'cadres' | 'cadreEnforcement'>,
  cadre: string,
): { readonly admitted: boolean; readonly requiresJustification: boolean } {
  if (rule.cadres.length === 0 || rule.cadres.includes(cadre)) {
    return { admitted: true, requiresJustification: false };
  }
  if (rule.cadreEnforcement === 'PREFERRED') {
    return { admitted: true, requiresJustification: true };
  }
  return { admitted: false, requiresJustification: false };
}
