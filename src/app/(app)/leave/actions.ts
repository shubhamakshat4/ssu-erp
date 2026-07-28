'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import type { FormState } from '@/components/action-form';
import { calendarDateSchema, uuidSchema } from '@/lib/contracts';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  adjustBalance,
  cancelApplication,
  exerciseDiscretion,
  previewApplication,
  submitApplication,
  type LeaveApplicationPreview,
} from '@/modules/business/leave/api';
import { getActiveAffiliationsForPerson } from '@/modules/platform/affiliation/api';

const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value));

const optionalRef = z
  .union([uuidSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

const applySchema = z.object({
  affiliationId: uuidSchema,
  leaveTypeCode: z.string().trim().min(1, 'Choose a leave type').max(16),
  fromDate: calendarDateSchema,
  toDate: calendarDateSchema,
  isHalfDay: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
  halfDaySession: z.enum(['FIRST', 'SECOND']).optional(),
  reason: optionalText(),
  contactDuringLeave: optionalText(120),
  justification: optionalText(),
  relieverAffiliationId: optionalRef,
  handoverNotes: optionalText(),
  documentId: optionalRef,
  bondDocumentId: optionalRef,
  isEmergency: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
  emergencyReason: optionalText(),
  externalAssignment: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
});

/**
 * The live panel's state.
 *
 * A preview is not a draft: nothing is written, and the applicant can change
 * their dates as often as they like. What it buys is that the overflow plan and
 * the excluded holidays are on the screen *before* the submit button, which is
 * the whole of the PRD's apply-for-leave requirement.
 */
export type PreviewState =
  | { readonly status: 'idle' }
  | { readonly status: 'ready'; readonly preview: LeaveApplicationPreview }
  | { readonly status: 'error'; readonly message: string };

export async function previewLeaveAction(_state: PreviewState, formData: FormData): Promise<PreviewState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', message: actor.error.message };

  const parsed = applySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { status: 'error', message: parsed.error.issues[0]?.message ?? 'Choose a type and some dates.' };
  }

  const result = await previewApplication(actor.data, {
    ...parsed.data,
    halfDaySession: parsed.data.halfDaySession ?? null,
  });
  if (isErr(result)) return { status: 'error', message: result.error.message };

  return { status: 'ready', preview: result.data };
}

export async function submitLeaveAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = applySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return {
      status: 'error',
      error: {
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'Some details need correcting.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.') || undefined,
          message: issue.message,
        })),
      },
    };
  }

  const result = await submitApplication(actor.data, {
    ...parsed.data,
    halfDaySession: parsed.data.halfDaySession ?? null,
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/leave');
  return {
    status: 'success',
    message: `Submitted. ${result.data.workingDays} ${result.data.workingDays === 1 ? 'day' : 'days'} of ${result.data.leaveTypeName}, now with your approving authority.`,
  };
}

const cancelSchema = z.object({
  applicationId: uuidSchema,
  reason: z.string().trim().min(1, 'Say why').max(500),
});

export async function cancelLeaveAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = cancelSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Cancelling needs a reason.');

  const result = await cancelApplication(actor.data, parsed.data.applicationId, parsed.data.reason);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/leave');
  revalidatePath(`/leave/${parsed.data.applicationId}`);
  return {
    status: 'success',
    message:
      result.data.status === 'WITHDRAWN'
        ? 'Withdrawn. It has left your approver’s queue.'
        : 'Cancelled. The days have gone back to your balance and the reversal is in the ledger.',
  };
}

const discretionSchema = z.object({
  applicationId: uuidSchema,
  reason: z.string().trim().min(1, 'Say why the limit is being exceeded').max(500),
});

export async function exerciseDiscretionAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = discretionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Exercising discretion needs a reason.');

  const result = await exerciseDiscretion(actor.data, parsed.data.applicationId, parsed.data.reason);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(`/leave/${parsed.data.applicationId}`);
  return {
    status: 'success',
    message: `Recorded. All ${result.data.workingDays} days are now charged to ${result.data.leaveTypeName}.`,
  };
}

const adjustSchema = z.object({
  affiliationId: uuidSchema,
  leaveTypeId: uuidSchema,
  year: z.coerce.number().int().min(2000).max(2100),
  days: z.coerce.number().refine((value) => value !== 0, 'An adjustment of nothing is not an adjustment'),
  reason: z.string().trim().min(1, 'A balance adjustment needs a reason').max(500),
});

export async function adjustBalanceAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = adjustSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return invalid(parsed.error.issues[0]?.message ?? 'Some details need correcting.');
  }

  const result = await adjustBalance(actor.data, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/leave/desk');
  return {
    status: 'success',
    message: `Adjusted by ${parsed.data.days} days. The balance now reads ${result.data.balanceAfter}, and both the ledger and the audit log say who did it and why.`,
  };
}

/** The signed-in person's own affiliation, for the screens that assume it. */
export async function getOwnAffiliationId(): Promise<string | null> {
  const actor = await getCurrentActor();
  if (isErr(actor) || actor.data.personId === null) return null;

  const result = await getActiveAffiliationsForPerson(actor.data, actor.data.personId);
  if (isErr(result)) return null;
  return result.data[0]?.id ?? null;
}

function invalid(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}
