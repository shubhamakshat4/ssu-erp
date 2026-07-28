/**
 * Test fixtures for the rules engine.
 *
 * These are *shapes*, not policy. Each builder starts from a neutral type and
 * the test turns on the one flag it is about, so a test that says "counting
 * holidays" reads as a statement about counting holidays rather than about
 * earned leave. The real numbers live in prisma/seed/data/leave-types.json and
 * are asserted against the database by verify:phase-9.
 */
import type { LeaveEligibilityRule, LeaveTypeConfig } from '@/modules/business/leave/domain/leave-type';

export const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

export function aLeaveType(overrides: Partial<LeaveTypeConfig> = {}): LeaveTypeConfig {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    code: 'TEST',
    name: 'Test Leave',
    shortName: 'Test',
    sortOrder: 0,
    status: 'ACTIVE',
    familyCode: null,
    entitlementDays: 10,
    entitlementSource: 'FIXED',
    creditMethod: 'ANNUAL_UPFRONT',
    accrualDivisorByCadre: null,
    prorateOnJoining: false,
    prorationMethod: 'NONE',
    countsInterveningHolidays: false,
    allowsPrefixSuffixHolidays: true,
    maxConsecutiveDays: null,
    allowsAuthorityOverride: false,
    overflowBehaviour: 'ALLOW',
    carryForward: false,
    maxAccumulation: null,
    lapseOn: 'YEAR_END',
    lapseAfterDays: null,
    encashable: false,
    encashmentMinServiceYears: null,
    encashableAccruedFrom: null,
    allowsHalfDay: false,
    isPaid: true,
    deductsFromBalance: true,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    requiresReliever: false,
    minAdvanceNoticeDays: null,
    allowsBackdated: false,
    requiresBond: false,
    fallbackLeaveTypeCode: null,
    approvalWorkflowCode: null,
    minPresenceRatio: null,
    eligibility: [],
    ...overrides,
  };
}

export function anEligibilityRule(overrides: Partial<LeaveEligibilityRule> = {}): LeaveEligibilityRule {
  return {
    id: '00000000-0000-4000-8000-0000000000e1',
    cadres: [],
    cadreEnforcement: 'STRICT',
    employmentCategories: [],
    employmentStatuses: [],
    minServiceMonths: null,
    gender: null,
    maxInCareer: null,
    maxEventsInCareer: null,
    maxPerEvent: null,
    requiresMinDaysWorked: null,
    note: null,
    ...overrides,
  };
}
