/**
 * Leave configuration — reading and editing the policy.
 *
 * The acceptance criterion for this phase is that changing casual leave's
 * maximum stretch from three days to five changes what the system validates,
 * with no code change. Everything here exists to make that true: the rules
 * engine in Phase 9 asks this service what the configuration says and never
 * knows a number of its own.
 *
 * Every edit is audited. A leave rule that changed without a name and a date
 * against it is the thing HR will be asked about six months later.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import {
  isSelfPair,
  orderPair,
  resolveFallbackChain,
  validateLeaveTypeConfig,
  type CadreEnforcement,
  type ConfigProblem,
  type CreditMethod,
  type EntitlementSource,
  type LapseRule,
  type LeaveEligibilityRule,
  type LeaveTypeConfig,
  type LeaveTypeStatus,
  type OverflowBehaviour,
  type ProrationMethod,
} from '@/modules/business/leave/domain/leave-type';
import {
  findCombination,
  findCombinations,
  findLeaveTypeByCode,
  findLeaveTypeById,
  findLeaveTypes,
  insertLeaveType,
  replaceEligibility,
  updateLeaveType,
  upsertCombination,
} from '@/modules/business/leave/infrastructure/leave-config.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { diffFields, fieldsOnCreate, recordAudit, searchAuditLog } from '@/modules/platform/audit/api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ENTITY_LEAVE_TYPE = 'leave_type';
const ENTITY_ELIGIBILITY = 'leave_type_eligibility';
const ENTITY_COMBINATION = 'leave_type_combination';

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type LeaveTypeRow = NonNullable<Awaited<ReturnType<typeof findLeaveTypeById>>>;

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

function toDivisors(value: unknown): Record<string, number> | null {
  if (value === null || value === undefined || typeof value !== 'object') return null;
  const out: Record<string, number> = {};
  for (const [cadre, divisor] of Object.entries(value as Record<string, unknown>)) {
    out[cadre] = Number(divisor);
  }
  return out;
}

function toEligibility(row: LeaveTypeRow['eligibility'][number]): LeaveEligibilityRule {
  return {
    id: row.id,
    cadres: row.cadres,
    cadreEnforcement: row.cadreEnforcement as CadreEnforcement,
    employmentCategories: row.employmentCategories,
    employmentStatuses: row.employmentStatuses,
    minServiceMonths: row.minServiceMonths,
    gender: row.gender,
    maxInCareer: toNumber(row.maxInCareer),
    maxEventsInCareer: row.maxEventsInCareer,
    maxPerEvent: toNumber(row.maxPerEvent),
    requiresMinDaysWorked: row.requiresMinDaysWorked,
    note: row.note,
  };
}

function toConfig(row: LeaveTypeRow): LeaveTypeConfig {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    shortName: row.shortName,
    sortOrder: row.sortOrder,
    status: row.status as LeaveTypeStatus,
    familyCode: row.familyCode,
    entitlementDays: toNumber(row.entitlementDays),
    entitlementSource: row.entitlementSource as EntitlementSource,
    creditMethod: row.creditMethod as CreditMethod,
    accrualDivisorByCadre: toDivisors(row.accrualDivisorByCadre),
    prorateOnJoining: row.prorateOnJoining,
    prorationMethod: row.prorationMethod as ProrationMethod,
    countsInterveningHolidays: row.countsInterveningHolidays,
    allowsPrefixSuffixHolidays: row.allowsPrefixSuffixHolidays,
    maxConsecutiveDays: row.maxConsecutiveDays,
    allowsAuthorityOverride: row.allowsAuthorityOverride,
    overflowBehaviour: row.overflowBehaviour as OverflowBehaviour,
    carryForward: row.carryForward,
    maxAccumulation: toNumber(row.maxAccumulation),
    lapseOn: row.lapseOn as LapseRule,
    lapseAfterDays: row.lapseAfterDays,
    encashable: row.encashable,
    encashmentMinServiceYears: row.encashmentMinServiceYears,
    encashableAccruedFrom: row.encashableAccruedFrom,
    allowsHalfDay: row.allowsHalfDay,
    isPaid: row.isPaid,
    deductsFromBalance: row.deductsFromBalance,
    requiresDocument: row.requiresDocument,
    documentRequiredAfterDays: row.documentRequiredAfterDays,
    requiresReliever: row.requiresReliever,
    minAdvanceNoticeDays: row.minAdvanceNoticeDays,
    allowsBackdated: row.allowsBackdated,
    requiresBond: row.requiresBond,
    fallbackLeaveTypeCode: row.fallbackLeaveTypeCode,
    approvalWorkflowCode: row.approvalWorkflowCode,
    minPresenceRatio: toNumber(row.minPresenceRatio),
    eligibility: row.eligibility.map(toEligibility),
  };
}

export async function getLeaveTypes(
  actor: Actor,
  options: { includeInactive?: boolean } = {},
  tx?: Tx,
): Promise<Result<readonly LeaveTypeConfig[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findLeaveTypes(options.includeInactive ?? false, tx);
  return ok(rows.map(toConfig));
}

export async function getLeaveType(
  actor: Actor,
  codeOrId: string,
  tx?: Tx,
): Promise<Result<LeaveTypeConfig>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_READ);
  if (isErr(allowed)) return allowed;

  // Codes are what a human types and ids are what a link carries, so both are
  // accepted — but the id column is a UUID and Postgres rejects 'CL' as one
  // before it can miss, so the shape decides which query runs.
  const row = UUID.test(codeOrId)
    ? await findLeaveTypeById(codeOrId, tx)
    : await findLeaveTypeByCode(codeOrId, tx);
  if (row === null) {
    return err(ERROR_CODES.NOT_FOUND, `No leave type ${codeOrId}.`);
  }
  return ok(toConfig(row));
}

/**
 * The chain a type falls through when its balance runs out, as codes.
 *
 * Sick leave falls back to earned leave and earned leave to leave without pay.
 * Phase 9's overflow plan walks this; it is resolved here rather than there so
 * the terminal type is a row in the database and not a literal in the engine.
 */
export async function getFallbackChain(
  actor: Actor,
  code: string,
  tx?: Tx,
): Promise<Result<readonly string[]>> {
  const types = await getLeaveTypes(actor, { includeInactive: true }, tx);
  if (isErr(types)) return types;

  const fallbacks = new Map(types.data.map((type) => [type.code, type.fallbackLeaveTypeCode]));
  if (!fallbacks.has(code)) {
    return err(ERROR_CODES.NOT_FOUND, `No leave type ${code}.`);
  }

  const { chain, cycle } = resolveFallbackChain(code, fallbacks);
  if (cycle) {
    return err(ERROR_CODES.VALIDATION_FAILED, `The fallback chain from ${code} loops back on itself: ${chain.join(' → ')}.`);
  }
  return ok(chain);
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

export interface EligibilityRuleInput {
  readonly cadres?: readonly string[];
  readonly cadreEnforcement?: CadreEnforcement;
  readonly employmentCategories?: readonly string[];
  readonly employmentStatuses?: readonly string[];
  readonly minServiceMonths?: number | null;
  readonly gender?: string | null;
  readonly maxInCareer?: number | null;
  readonly maxEventsInCareer?: number | null;
  readonly maxPerEvent?: number | null;
  readonly requiresMinDaysWorked?: number | null;
  readonly note?: string | null;
}

export interface LeaveTypeInput {
  readonly code: string;
  readonly name: string;
  readonly shortName: string;
  readonly sortOrder?: number;
  readonly status?: LeaveTypeStatus;
  readonly familyCode?: string | null;
  readonly entitlementDays?: number | null;
  readonly entitlementSource: EntitlementSource;
  readonly creditMethod: CreditMethod;
  readonly accrualDivisorByCadre?: Record<string, number> | null;
  readonly prorateOnJoining?: boolean;
  readonly prorationMethod?: ProrationMethod;
  readonly countsInterveningHolidays: boolean;
  readonly allowsPrefixSuffixHolidays?: boolean;
  readonly maxConsecutiveDays?: number | null;
  readonly allowsAuthorityOverride?: boolean;
  readonly overflowBehaviour: OverflowBehaviour;
  readonly carryForward?: boolean;
  readonly maxAccumulation?: number | null;
  readonly lapseOn: LapseRule;
  readonly lapseAfterDays?: number | null;
  readonly encashable?: boolean;
  readonly encashmentMinServiceYears?: number | null;
  readonly encashableAccruedFrom?: Date | null;
  readonly allowsHalfDay?: boolean;
  readonly isPaid?: boolean;
  readonly deductsFromBalance?: boolean;
  readonly requiresDocument?: boolean;
  readonly documentRequiredAfterDays?: number | null;
  readonly requiresReliever?: boolean;
  readonly minAdvanceNoticeDays?: number | null;
  readonly allowsBackdated?: boolean;
  readonly requiresBond?: boolean;
  readonly fallbackLeaveTypeCode?: string | null;
  readonly approvalWorkflowCode?: string | null;
  readonly minPresenceRatio?: number | null;
  readonly eligibility?: readonly EligibilityRuleInput[];
}

function problemsToError(problems: readonly ConfigProblem[]) {
  return err(
    ERROR_CODES.VALIDATION_FAILED,
    'The configuration is not internally consistent.',
    problems.map((problem) => ({ field: problem.field, message: problem.message })),
  );
}

function toRow(input: LeaveTypeInput, actorId: string | null) {
  return {
    code: input.code.toUpperCase(),
    name: input.name,
    shortName: input.shortName,
    sortOrder: input.sortOrder ?? 0,
    status: (input.status ?? 'ACTIVE') as never,
    familyCode: input.familyCode ?? null,
    entitlementDays: input.entitlementDays ?? null,
    entitlementSource: input.entitlementSource as never,
    creditMethod: input.creditMethod as never,
    accrualDivisorByCadre: input.accrualDivisorByCadre ?? undefined,
    prorateOnJoining: input.prorateOnJoining ?? false,
    prorationMethod: (input.prorationMethod ?? 'NONE') as never,
    countsInterveningHolidays: input.countsInterveningHolidays,
    allowsPrefixSuffixHolidays: input.allowsPrefixSuffixHolidays ?? true,
    maxConsecutiveDays: input.maxConsecutiveDays ?? null,
    allowsAuthorityOverride: input.allowsAuthorityOverride ?? false,
    overflowBehaviour: input.overflowBehaviour as never,
    carryForward: input.carryForward ?? false,
    maxAccumulation: input.maxAccumulation ?? null,
    lapseOn: input.lapseOn as never,
    lapseAfterDays: input.lapseAfterDays ?? null,
    encashable: input.encashable ?? false,
    encashmentMinServiceYears: input.encashmentMinServiceYears ?? null,
    encashableAccruedFrom: input.encashableAccruedFrom ?? null,
    allowsHalfDay: input.allowsHalfDay ?? false,
    isPaid: input.isPaid ?? true,
    deductsFromBalance: input.deductsFromBalance ?? true,
    requiresDocument: input.requiresDocument ?? false,
    documentRequiredAfterDays: input.documentRequiredAfterDays ?? null,
    requiresReliever: input.requiresReliever ?? false,
    minAdvanceNoticeDays: input.minAdvanceNoticeDays ?? null,
    allowsBackdated: input.allowsBackdated ?? false,
    requiresBond: input.requiresBond ?? false,
    fallbackLeaveTypeCode: input.fallbackLeaveTypeCode ?? null,
    approvalWorkflowCode: input.approvalWorkflowCode ?? null,
    minPresenceRatio: input.minPresenceRatio ?? null,
    updatedBy: actorId,
  };
}

function toEligibilityRows(rules: readonly EligibilityRuleInput[], actorId: string | null) {
  return rules.map((rule) => ({
    cadres: [...(rule.cadres ?? [])],
    cadreEnforcement: (rule.cadreEnforcement ?? 'STRICT') as never,
    employmentCategories: [...(rule.employmentCategories ?? [])],
    employmentStatuses: [...(rule.employmentStatuses ?? [])],
    minServiceMonths: rule.minServiceMonths ?? null,
    gender: rule.gender ?? null,
    maxInCareer: rule.maxInCareer ?? null,
    maxEventsInCareer: rule.maxEventsInCareer ?? null,
    maxPerEvent: rule.maxPerEvent ?? null,
    requiresMinDaysWorked: rule.requiresMinDaysWorked ?? null,
    note: rule.note ?? null,
    createdBy: actorId,
    updatedBy: actorId,
  }));
}

export async function createLeaveType(actor: Actor, input: LeaveTypeInput): Promise<Result<LeaveTypeConfig>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_MANAGE);
  if (isErr(allowed)) return allowed;

  const problems = validateLeaveTypeConfig({
    ...toRow(input, null),
    entitlementDays: input.entitlementDays ?? null,
    accrualDivisorByCadre: input.accrualDivisorByCadre ?? null,
    entitlementSource: input.entitlementSource,
    creditMethod: input.creditMethod,
    prorationMethod: input.prorationMethod ?? 'NONE',
    overflowBehaviour: input.overflowBehaviour,
    lapseOn: input.lapseOn,
    maxAccumulation: input.maxAccumulation ?? null,
  });
  if (problems.length > 0) return problemsToError(problems);

  const existing = await findLeaveTypeByCode(input.code.toUpperCase());
  if (existing !== null) {
    return err(ERROR_CODES.ALREADY_EXISTS, `Leave type ${input.code} already exists.`);
  }

  return withTransaction(async (tx) => {
    const created = await insertLeaveType(
      { ...toRow(input, actor.userAccountId), createdBy: actor.userAccountId },
      tx,
    );
    await replaceEligibility(created.id, toEligibilityRows(input.eligibility ?? [], actor.userAccountId), tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_LEAVE_TYPE,
          entityId: created.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(created),
        },
      ],
      tx,
    );

    const row = await findLeaveTypeById(created.id, tx);
    return row === null
      ? err(ERROR_CODES.NOT_FOUND, 'The leave type vanished mid-transaction.')
      : ok(toConfig(row));
  });
}

/**
 * Edits a leave type.
 *
 * This is the acceptance criterion in one function: change `maxConsecutiveDays`
 * for casual leave from three to five here, and every validation downstream
 * behaves differently on the next request. No deploy, no migration.
 */
export async function updateLeaveTypeConfig(
  actor: Actor,
  id: string,
  input: Partial<LeaveTypeInput>,
): Promise<Result<LeaveTypeConfig>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_MANAGE);
  if (isErr(allowed)) return allowed;

  const before = await findLeaveTypeById(id);
  if (before === null) {
    return err(ERROR_CODES.NOT_FOUND, 'No such leave type.');
  }

  const current = toConfig(before);
  const merged: LeaveTypeInput = {
    ...current,
    ...input,
    accrualDivisorByCadre:
      input.accrualDivisorByCadre ??
      (current.accrualDivisorByCadre === null ? null : { ...current.accrualDivisorByCadre }),
    // Codes are not editable: they appear in fallback chains and in the seed,
    // and renaming one silently would break both.
    code: current.code,
  };

  const problems = validateLeaveTypeConfig({
    code: merged.code,
    entitlementDays: merged.entitlementDays ?? null,
    entitlementSource: merged.entitlementSource,
    creditMethod: merged.creditMethod,
    accrualDivisorByCadre: merged.accrualDivisorByCadre ?? null,
    prorateOnJoining: merged.prorateOnJoining ?? false,
    prorationMethod: merged.prorationMethod ?? 'NONE',
    maxConsecutiveDays: merged.maxConsecutiveDays ?? null,
    overflowBehaviour: merged.overflowBehaviour,
    carryForward: merged.carryForward ?? false,
    maxAccumulation: merged.maxAccumulation ?? null,
    lapseOn: merged.lapseOn,
    lapseAfterDays: merged.lapseAfterDays ?? null,
    encashable: merged.encashable ?? false,
    encashmentMinServiceYears: merged.encashmentMinServiceYears ?? null,
    documentRequiredAfterDays: merged.documentRequiredAfterDays ?? null,
    minAdvanceNoticeDays: merged.minAdvanceNoticeDays ?? null,
    fallbackLeaveTypeCode: merged.fallbackLeaveTypeCode ?? null,
  });
  if (problems.length > 0) return problemsToError(problems);

  if (merged.fallbackLeaveTypeCode !== null && merged.fallbackLeaveTypeCode !== undefined) {
    const target = await findLeaveTypeByCode(merged.fallbackLeaveTypeCode);
    if (target === null) {
      return err(ERROR_CODES.VALIDATION_FAILED, `There is no leave type ${merged.fallbackLeaveTypeCode} to fall back to.`);
    }
  }

  return withTransaction(async (tx) => {
    const updated = await updateLeaveType(id, toRow(merged, actor.userAccountId), tx);

    const entries = [
      {
        entityType: ENTITY_LEAVE_TYPE,
        entityId: id,
        action: 'UPDATE' as const,
        changedFields: diffFields(before, updated),
      },
    ];

    if (input.eligibility !== undefined) {
      await replaceEligibility(id, toEligibilityRows(input.eligibility, actor.userAccountId), tx);
      entries.push({
        entityType: ENTITY_ELIGIBILITY,
        entityId: id,
        action: 'UPDATE' as const,
        changedFields: diffFields(
          { rules: before.eligibility.length },
          { rules: input.eligibility.length },
        ),
      });
    }

    await recordAudit(actor, entries, tx);

    const row = await findLeaveTypeById(id, tx);
    return row === null
      ? err(ERROR_CODES.NOT_FOUND, 'The leave type vanished mid-transaction.')
      : ok(toConfig(row));
  });
}

// ---------------------------------------------------------------------------
// The combination matrix
// ---------------------------------------------------------------------------

export interface CombinationCell {
  readonly aCode: string;
  readonly bCode: string;
  readonly isAllowed: boolean;
  readonly note: string | null;
  /** True where no rule has been recorded — the default is to permit. */
  readonly isDefault: boolean;
}

export interface CombinationMatrix {
  readonly codes: readonly string[];
  readonly cells: readonly CombinationCell[];
}

/**
 * The whole matrix, both directions.
 *
 * Stored once per unordered pair, returned for both orderings, so the caller
 * can look up (CL, SL) or (SL, CL) and get the same answer. That is what
 * "symmetric" means here: not two rows agreeing, but one row read twice.
 */
export async function getCombinationMatrix(actor: Actor, tx?: Tx): Promise<Result<CombinationMatrix>> {
  const types = await getLeaveTypes(actor, { includeInactive: false }, tx);
  if (isErr(types)) return types;

  const codeById = new Map(types.data.map((type) => [type.id, type.code]));
  const rows = await findCombinations(tx);

  const cells: CombinationCell[] = [];
  const recorded = new Set<string>();

  for (const row of rows) {
    const aCode = codeById.get(row.leaveTypeAId);
    const bCode = codeById.get(row.leaveTypeBId);
    if (aCode === undefined || bCode === undefined) continue;

    for (const [first, second] of [
      [aCode, bCode],
      [bCode, aCode],
    ]) {
      if (first === undefined || second === undefined) continue;
      cells.push({ aCode: first, bCode: second, isAllowed: row.isAllowed, note: row.note, isDefault: false });
      recorded.add(`${first}|${second}`);
    }
  }

  // Unrecorded pairs are permitted. Saying so explicitly beats leaving a hole
  // in the grid that a reader has to interpret.
  for (const a of types.data) {
    for (const b of types.data) {
      if (a.code === b.code) continue;
      if (recorded.has(`${a.code}|${b.code}`)) continue;
      cells.push({ aCode: a.code, bCode: b.code, isAllowed: true, note: null, isDefault: true });
    }
  }

  return ok({ codes: types.data.map((type) => type.code), cells });
}

/**
 * Whether two leave types may abut or overlap.
 *
 * Asked by Phase 9's combination rule for every application that touches an
 * existing approved one.
 */
export async function isCombinationAllowed(
  actor: Actor,
  aCode: string,
  bCode: string,
  tx?: Tx,
): Promise<Result<{ readonly isAllowed: boolean; readonly note: string | null }>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_READ);
  if (isErr(allowed)) return allowed;

  const [a, b] = await Promise.all([findLeaveTypeByCode(aCode, tx), findLeaveTypeByCode(bCode, tx)]);
  if (a === null || b === null) {
    return err(ERROR_CODES.NOT_FOUND, 'One of those leave types does not exist.');
  }
  if (isSelfPair(a.id, b.id)) return ok({ isAllowed: true, note: null });

  const [first, second] = orderPair(a.id, b.id);
  const row = await findCombination(first, second, tx);
  return ok(row === null ? { isAllowed: true, note: null } : { isAllowed: row.isAllowed, note: row.note });
}

export async function setCombination(
  actor: Actor,
  aCode: string,
  bCode: string,
  isAllowed: boolean,
  note?: string | null,
): Promise<Result<{ readonly aCode: string; readonly bCode: string; readonly isAllowed: boolean }>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_MANAGE);
  if (isErr(allowed)) return allowed;

  const [a, b] = await Promise.all([findLeaveTypeByCode(aCode), findLeaveTypeByCode(bCode)]);
  if (a === null || b === null) {
    return err(ERROR_CODES.NOT_FOUND, 'One of those leave types does not exist.');
  }
  if (isSelfPair(a.id, b.id)) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A leave type cannot be combined with itself.');
  }

  const [first, second] = orderPair(a.id, b.id);

  return withTransaction(async (tx) => {
    const before = await findCombination(first, second, tx);
    const row = await upsertCombination(first, second, isAllowed, note ?? null, actor.userAccountId, tx);

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_COMBINATION,
          entityId: row.id,
          action: before === null ? 'CREATE' : 'UPDATE',
          changedFields:
            before === null
              ? fieldsOnCreate({ pair: `${a.code}+${b.code}`, isAllowed, note: note ?? null })
              : diffFields(
                  { isAllowed: before.isAllowed, note: before.note },
                  { isAllowed, note: note ?? null },
                ),
        },
      ],
      tx,
    );

    return ok({ aCode: a.code, bCode: b.code, isAllowed });
  });
}

// ---------------------------------------------------------------------------
// Configuration audit
// ---------------------------------------------------------------------------

/**
 * Who changed which rule, and when.
 *
 * Reads platform/audit rather than keeping its own history: one audit log, one
 * answer. Restricted to the three configuration entity types so the screen is
 * about the policy rather than about everything that ever happened.
 */
export async function getConfigurationAudit(
  actor: Actor,
  options: { from?: Date; to?: Date; page?: number; pageSize?: number } = {},
) {
  const allowed = requirePermission(actor, PERMISSIONS.LEAVE_TYPE_READ);
  if (isErr(allowed)) return allowed;

  return searchAuditLog(actor, {
    entityTypes: [ENTITY_LEAVE_TYPE, ENTITY_ELIGIBILITY, ENTITY_COMBINATION],
    from: options.from === undefined ? undefined : toCalendarDay(options.from),
    to: options.to === undefined ? undefined : toCalendarDay(options.to),
    page: options.page,
    pageSize: options.pageSize,
  });
}
