'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import type { FormState } from '@/components/action-form';
import { calendarDateSchema, uuidSchema } from '@/lib/contracts';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  commitEmployeeImport,
  createEmployee,
  recordConfirmation,
  requestCorrection,
  resolveCorrection,
  validateEmployeeImport,
  type ImportPreview,
} from '@/modules/business/employee/api';

const optionalRef = z
  .union([uuidSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

const optionalText = (max = 160) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value.length === 0 ? null : value));

const createEmployeeSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  middleName: optionalText(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  dateOfBirth: calendarDateSchema.nullable().optional().default(null),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']).optional(),
  personalEmail: optionalText(120),
  personalMobile: optionalText(20),
  type: z.enum(['EMPLOYMENT', 'CONTRACT', 'GUEST_ENGAGEMENT']),
  employmentCategory: z.enum([
    'REGULAR',
    'CONTRACT',
    'CONSULTANT',
    'GUEST_FACULTY',
    'VISITING_PROFESSOR',
    'PROFESSOR_OF_PRACTICE',
    'HONORARY',
    'COLLABORATOR',
  ]),
  cadre: z.enum(['TEACHING', 'NON_TEACHING']),
  dateOfJoining: calendarDateSchema,
  endDate: calendarDateSchema.nullable().optional().default(null),
  employeeNumber: optionalText(40),
  legalEntityId: optionalRef,
  initialStatus: z.enum(['PROBATION', 'CONFIRMED', 'PROBATION_EXTENDED']).default('PROBATION'),
  orgUnitId: optionalRef,
  designationId: optionalRef,
  gradeId: optionalRef,
  costCenterId: optionalRef,
  locationId: optionalRef,
  officialEmail: optionalText(120),
  officialMobile: optionalText(20),
  emergencyContactName: optionalText(120),
  emergencyContactPhone: optionalText(20),
  bankAccount: optionalText(40),
  ifsc: optionalText(20),
});

function invalid(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}

export async function createEmployeeAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = createEmployeeSchema.safeParse(Object.fromEntries(formData));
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

  const result = await createEmployee(actor.data, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/employees');
  return {
    status: 'success',
    message: `${parsed.data.firstName} ${parsed.data.lastName} created — university id ${result.data.universityId}, employee number ${result.data.employeeNumber ?? 'not issued'}.`,
  };
}

/**
 * The import's two phases, as one state machine.
 *
 * Validation writes nothing and reports every problem; only a clean file can be
 * committed. An import that half-succeeds leaves HR reconciling by hand.
 */
export type ImportState =
  | { readonly status: 'idle' }
  | { readonly status: 'validated'; readonly preview: ImportPreview; readonly csv: string }
  | { readonly status: 'committed'; readonly created: number }
  | { readonly status: 'error'; readonly message: string };

export async function validateImportAction(_state: ImportState, formData: FormData): Promise<ImportState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', message: actor.error.message };

  const csv = String(formData.get('csv') ?? '');
  if (csv.trim() === '') return { status: 'error', message: 'Paste the file contents to check them.' };

  const result = await validateEmployeeImport(actor.data, csv);
  if (isErr(result)) return { status: 'error', message: result.error.message };

  return { status: 'validated', preview: result.data, csv };
}

export async function commitImportAction(_state: ImportState, formData: FormData): Promise<ImportState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', message: actor.error.message };

  const csv = String(formData.get('csv') ?? '');
  const result = await commitEmployeeImport(actor.data, csv);
  if (isErr(result)) return { status: 'error', message: result.error.message };

  revalidatePath('/employees');
  return { status: 'committed', created: result.data.created };
}

const confirmSchema = z.object({ affiliationId: uuidSchema, confirmationDate: calendarDateSchema });

export async function confirmEmployeeAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = confirmSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Choose an employee and a date.');

  const result = await recordConfirmation(actor.data, parsed.data.affiliationId, parsed.data.confirmationDate);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/employees');
  return {
    status: 'success',
    message: 'Confirmed. Earned leave accrued during probation becomes available from this date (ASM-16).',
  };
}

const correctionSchema = z.object({
  personId: uuidSchema,
  affiliationId: optionalRef,
  fieldKey: z.string().trim().min(1).max(60),
  currentValue: optionalText(200),
  requestedValue: z.string().trim().min(1, 'Say what it should be').max(200),
  reason: optionalText(500),
});

export async function requestCorrectionAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = correctionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Some details need correcting.');

  const result = await requestCorrection(actor.data, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/employees');
  return { status: 'success', message: 'Correction requested. HR will review it.' };
}

const resolveSchema = z.object({
  correctionId: uuidSchema,
  status: z.enum(['ACCEPTED', 'REJECTED']),
  note: optionalText(500),
});

export async function resolveCorrectionAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = resolveSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Choose a request and an outcome.');

  const result = await resolveCorrection(
    actor.data,
    parsed.data.correctionId,
    parsed.data.status,
    parsed.data.note,
  );
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/employees');
  return { status: 'success', message: `Correction ${parsed.data.status.toLowerCase()}.` };
}
