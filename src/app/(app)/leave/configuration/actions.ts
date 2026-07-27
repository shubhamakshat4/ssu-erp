'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import type { FormState } from '@/components/action-form';
import { uuidSchema } from '@/lib/contracts';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  setCombination,
  updateLeaveTypeConfig,
  type EligibilityRuleInput,
  type LeaveTypeInput,
} from '@/modules/business/leave/api';

const PATH = '/leave/configuration';

/** A checkbox that is absent from the form data means unchecked, not unchanged. */
const checkbox = z
  .union([z.literal('on'), z.literal('true'), z.literal('')])
  .optional()
  .transform((value) => value === 'on' || value === 'true');

const optionalNumber = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : Number(value)))
  .refine((value) => value === null || Number.isFinite(value), 'must be a number');

const optionalText = (max = 64) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value));

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((value) =>
    value === undefined || value === '' ? null : new Date(`${value}T00:00:00.000Z`),
  );

const leaveTypeSchema = z.object({
  id: uuidSchema,
  name: z.string().trim().min(1, 'A name is required').max(120),
  shortName: z.string().trim().min(1, 'A short name is required').max(32),
  sortOrder: z.coerce.number().int().min(0).default(0),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  familyCode: optionalText(16),

  entitlementDays: optionalNumber,
  entitlementSource: z.enum(['FIXED', 'ACCRUAL', 'COMMITTEE', 'EARNED_FROM_ATTENDANCE', 'UNLIMITED']),
  creditMethod: z.enum(['ANNUAL_UPFRONT', 'MONTHLY_ACCRUAL', 'PER_EVENT', 'NONE']),
  divisorTeaching: optionalNumber,
  divisorNonTeaching: optionalNumber,
  prorateOnJoining: checkbox,
  prorationMethod: z.enum(['MONTHLY_HALF_DAY_GRANULARITY', 'NONE']),

  countsInterveningHolidays: checkbox,
  allowsPrefixSuffixHolidays: checkbox,

  maxConsecutiveDays: optionalNumber,
  allowsAuthorityOverride: checkbox,
  overflowBehaviour: z.enum(['LWP', 'REJECT', 'ALLOW']),

  carryForward: checkbox,
  maxAccumulation: optionalNumber,
  lapseOn: z.enum(['YEAR_END', 'FIXED_DAYS', 'NEVER']),
  lapseAfterDays: optionalNumber,

  encashable: checkbox,
  encashmentMinServiceYears: optionalNumber,
  encashableAccruedFrom: optionalDate,

  allowsHalfDay: checkbox,
  isPaid: checkbox,
  deductsFromBalance: checkbox,

  requiresDocument: checkbox,
  documentRequiredAfterDays: optionalNumber,

  requiresReliever: checkbox,
  minAdvanceNoticeDays: optionalNumber,
  allowsBackdated: checkbox,
  requiresBond: checkbox,

  fallbackLeaveTypeCode: optionalText(16),
  approvalWorkflowCode: optionalText(64),
});

export async function updateLeaveTypeAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = leaveTypeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return {
      status: 'error',
      error: {
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Some values need correcting.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.') || undefined,
          message: issue.message,
        })),
      },
    };
  }

  const { id, divisorTeaching, divisorNonTeaching, ...rest } = parsed.data;

  // Two form fields, one jsonb column. Absent divisors mean no accrual rather
  // than an accrual of nothing.
  const divisors: Record<string, number> = {};
  if (divisorTeaching !== null) divisors.TEACHING = divisorTeaching;
  if (divisorNonTeaching !== null) divisors.NON_TEACHING = divisorNonTeaching;

  const input: Partial<LeaveTypeInput> = {
    ...rest,
    accrualDivisorByCadre: Object.keys(divisors).length === 0 ? null : divisors,
  };

  const result = await updateLeaveTypeConfig(actor.data, id, input);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(PATH);
  return {
    status: 'success',
    message: `${result.data.name} updated. The change applies to the next application validated — no deploy needed.`,
  };
}

const eligibilitySchema = z.object({
  id: uuidSchema,
  rules: z.string(),
});

const ruleShape = z.array(
  z.object({
    cadres: z.array(z.string()).optional(),
    cadreEnforcement: z.enum(['STRICT', 'PREFERRED']).optional(),
    employmentCategories: z.array(z.string()).optional(),
    employmentStatuses: z.array(z.string()).optional(),
    minServiceMonths: z.number().nullable().optional(),
    gender: z.string().nullable().optional(),
    maxInCareer: z.number().nullable().optional(),
    maxEventsInCareer: z.number().nullable().optional(),
    maxPerEvent: z.number().nullable().optional(),
    requiresMinDaysWorked: z.number().nullable().optional(),
    note: z.string().nullable().optional(),
  }),
);

/**
 * The eligibility rules for one type, replaced wholesale.
 *
 * The builder posts the whole set as JSON rather than one rule per form: a rule
 * is a conjunction of six lists and four numbers, and editing them one field at
 * a time through separate round trips would let a half-saved rule admit people
 * nobody intended.
 */
export async function setEligibilityAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = eligibilitySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Choose a leave type.');

  let rules: EligibilityRuleInput[];
  try {
    rules = ruleShape.parse(JSON.parse(parsed.data.rules)) as EligibilityRuleInput[];
  } catch {
    return invalid('The eligibility rules could not be read. Check the fields and try again.');
  }

  const result = await updateLeaveTypeConfig(actor.data, parsed.data.id, { eligibility: rules });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(PATH);
  return {
    status: 'success',
    message: `${String(rules.length)} eligibility ${rules.length === 1 ? 'rule' : 'rules'} saved for ${result.data.name}.`,
  };
}

const combinationSchema = z.object({
  aCode: z.string().trim().min(1).max(16),
  bCode: z.string().trim().min(1).max(16),
  isAllowed: z.enum(['true', 'false']).transform((value) => value === 'true'),
  note: optionalText(200),
});

export async function setCombinationAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = combinationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Choose two leave types and whether they may be combined.');

  const result = await setCombination(
    actor.data,
    parsed.data.aCode,
    parsed.data.bCode,
    parsed.data.isAllowed,
    parsed.data.note,
  );
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(PATH);
  return {
    status: 'success',
    message: `${result.data.aCode} and ${result.data.bCode} may ${result.data.isAllowed ? '' : 'not '}be combined. The matrix holds one rule per pair, so the opposite cell changed with it.`,
  };
}

function invalid(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}
