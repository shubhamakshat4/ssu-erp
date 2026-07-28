/**
 * Leave configuration — the sixteen leave types of the policy.
 *
 * Every value comes from `data/leave-types.json` and none from this file. That
 * separation is the point: CLAUDE.md guardrail 7 forbids a hardcoded leave rule
 * in src/, and a seeder full of literals would only move the problem one
 * directory. What lives here is the shape of the data, not the data.
 *
 * Re-running restores the policy baseline, overwriting edits made in the
 * configuration screens. That is what a seed is for; the screens are what
 * changes a rule for good.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PrismaClient } from '@prisma/client';

const here = dirname(fileURLToPath(import.meta.url));

interface EligibilitySeed {
  cadres?: string[];
  cadreEnforcement?: 'STRICT' | 'PREFERRED';
  employmentCategories?: string[];
  employmentStatuses?: string[];
  minServiceMonths?: number;
  gender?: string;
  maxInCareer?: number;
  maxEventsInCareer?: number;
  maxPerEvent?: number;
  requiresMinDaysWorked?: number;
  note?: string;
}

interface LeaveTypeSeed {
  code: string;
  name: string;
  shortName: string;
  sortOrder: number;
  familyCode?: string;
  entitlementDays?: number;
  entitlementSource: string;
  creditMethod: string;
  accrualDivisorByCadre?: Record<string, number>;
  prorateOnJoining?: boolean;
  prorationMethod?: string;
  countsInterveningHolidays: boolean;
  allowsPrefixSuffixHolidays?: boolean;
  maxConsecutiveDays?: number;
  allowsAuthorityOverride?: boolean;
  overflowBehaviour: string;
  carryForward?: boolean;
  maxAccumulation?: number;
  lapseOn: string;
  lapseAfterDays?: number;
  encashable?: boolean;
  encashmentMinServiceYears?: number;
  encashableAccruedFrom?: string;
  allowsHalfDay?: boolean;
  isPaid?: boolean;
  deductsFromBalance?: boolean;
  requiresDocument?: boolean;
  documentRequiredAfterDays?: number;
  requiresReliever?: boolean;
  minAdvanceNoticeDays?: number;
  allowsBackdated?: boolean;
  requiresBond?: boolean;
  fallbackLeaveTypeCode?: string;
  approvalWorkflowCode?: string;
  minPresenceRatio?: number;
  note?: string;
  eligibility: EligibilitySeed[];
}

interface CombinationSeed {
  a: string;
  b: string;
  isAllowed: boolean;
  note?: string;
}

interface LeaveConfigFile {
  leaveTypes: LeaveTypeSeed[];
  combinations: CombinationSeed[];
}

export function readLeaveConfig(): LeaveConfigFile {
  const raw = readFileSync(join(here, 'data', 'leave-types.json'), 'utf8');
  return JSON.parse(raw) as LeaveConfigFile;
}

/** Everything the row needs, with the defaults the JSON leaves out. */
function toRow(seed: LeaveTypeSeed) {
  return {
    code: seed.code,
    name: seed.name,
    shortName: seed.shortName,
    sortOrder: seed.sortOrder,
    status: 'ACTIVE' as const,
    familyCode: seed.familyCode ?? null,
    entitlementDays: seed.entitlementDays ?? null,
    entitlementSource: seed.entitlementSource as never,
    creditMethod: seed.creditMethod as never,
    accrualDivisorByCadre: seed.accrualDivisorByCadre ?? undefined,
    prorateOnJoining: seed.prorateOnJoining ?? false,
    prorationMethod: (seed.prorationMethod ?? 'NONE') as never,
    countsInterveningHolidays: seed.countsInterveningHolidays,
    allowsPrefixSuffixHolidays: seed.allowsPrefixSuffixHolidays ?? true,
    maxConsecutiveDays: seed.maxConsecutiveDays ?? null,
    allowsAuthorityOverride: seed.allowsAuthorityOverride ?? false,
    overflowBehaviour: seed.overflowBehaviour as never,
    carryForward: seed.carryForward ?? false,
    maxAccumulation: seed.maxAccumulation ?? null,
    lapseOn: seed.lapseOn as never,
    lapseAfterDays: seed.lapseAfterDays ?? null,
    encashable: seed.encashable ?? false,
    encashmentMinServiceYears: seed.encashmentMinServiceYears ?? null,
    encashableAccruedFrom:
      seed.encashableAccruedFrom === undefined ? null : new Date(`${seed.encashableAccruedFrom}T00:00:00.000Z`),
    allowsHalfDay: seed.allowsHalfDay ?? false,
    isPaid: seed.isPaid ?? true,
    deductsFromBalance: seed.deductsFromBalance ?? true,
    requiresDocument: seed.requiresDocument ?? false,
    documentRequiredAfterDays: seed.documentRequiredAfterDays ?? null,
    requiresReliever: seed.requiresReliever ?? false,
    minAdvanceNoticeDays: seed.minAdvanceNoticeDays ?? null,
    allowsBackdated: seed.allowsBackdated ?? false,
    requiresBond: seed.requiresBond ?? false,
    fallbackLeaveTypeCode: seed.fallbackLeaveTypeCode ?? null,
    approvalWorkflowCode: seed.approvalWorkflowCode ?? null,
    minPresenceRatio: seed.minPresenceRatio ?? null,
  };
}

export async function seedLeaveConfiguration(db: PrismaClient): Promise<void> {
  const config = readLeaveConfig();
  const byCode = new Map<string, string>();

  for (const seed of config.leaveTypes) {
    const row = toRow(seed);
    const leaveType = await db.leaveType.upsert({
      where: { code: seed.code },
      create: row,
      update: { ...row, deletedAt: null },
    });
    byCode.set(seed.code, leaveType.id);

    // Eligibility rules have no natural key, so they are replaced wholesale.
    // They are configuration rather than history: nothing references one.
    await db.leaveTypeEligibility.deleteMany({ where: { leaveTypeId: leaveType.id } });
    for (const rule of seed.eligibility) {
      await db.leaveTypeEligibility.create({
        data: {
          leaveTypeId: leaveType.id,
          cadres: rule.cadres ?? [],
          cadreEnforcement: (rule.cadreEnforcement ?? 'STRICT') as never,
          employmentCategories: rule.employmentCategories ?? [],
          employmentStatuses: rule.employmentStatuses ?? [],
          minServiceMonths: rule.minServiceMonths ?? null,
          gender: rule.gender ?? null,
          maxInCareer: rule.maxInCareer ?? null,
          maxEventsInCareer: rule.maxEventsInCareer ?? null,
          maxPerEvent: rule.maxPerEvent ?? null,
          requiresMinDaysWorked: rule.requiresMinDaysWorked ?? null,
          note: rule.note ?? null,
        },
      });
    }
  }

  // A fallback chain that names a type nobody seeded would fail silently at the
  // moment an employee runs out of sick leave, which is the worst possible
  // moment to discover it.
  for (const seed of config.leaveTypes) {
    if (seed.fallbackLeaveTypeCode !== undefined && !byCode.has(seed.fallbackLeaveTypeCode)) {
      throw new Error(`${seed.code} falls back to ${seed.fallbackLeaveTypeCode}, which is not seeded`);
    }
  }

  for (const pair of config.combinations) {
    const aId = byCode.get(pair.a);
    const bId = byCode.get(pair.b);
    if (aId === undefined || bId === undefined) {
      throw new Error(`combination ${pair.a}+${pair.b} names a leave type that is not seeded`);
    }

    // Stored once per unordered pair, ids ascending, so the matrix cannot
    // contradict itself by holding both directions with different answers.
    const [first, second] = aId < bId ? [aId, bId] : [bId, aId];
    await db.leaveTypeCombination.upsert({
      where: { leaveTypeAId_leaveTypeBId: { leaveTypeAId: first, leaveTypeBId: second } },
      create: { leaveTypeAId: first, leaveTypeBId: second, isAllowed: pair.isAllowed, note: pair.note ?? null },
      update: { isAllowed: pair.isAllowed, note: pair.note ?? null, deletedAt: null },
    });
  }

  const families = new Set(config.leaveTypes.map((type) => type.familyCode ?? type.code));
  console.log(
    `  leave configuration: ${config.leaveTypes.length} types in ${families.size} policy families, ${config.combinations.length} combination rules`,
  );
}
