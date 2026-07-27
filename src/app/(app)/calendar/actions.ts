'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import type { FormState } from '@/components/action-form';
import { calendarDateSchema, uuidSchema } from '@/lib/contracts';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {

  addDeclaredVacation,
  addHolidays,
  copyHolidaysFromYear,
  createCalendar,
  setWorkingPattern,
  type WorkingPatternRule,
} from '@/modules/platform/calendar/api';

const optionalRef = z
  .union([uuidSchema, z.literal('')])
  .optional()
  .transform((value) => (value === undefined || value === '' ? null : value));

const createCalendarSchema = z.object({
  name: z.string().trim().min(1, 'A name is required').max(120),
  year: z.coerce.number().int().min(2000).max(2100),
  legalEntityId: optionalRef,
  locationId: optionalRef,
  orgUnitId: optionalRef,
  isDefault: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
});

const addHolidaySchema = z.object({
  calendarId: uuidSchema,
  date: calendarDateSchema,
  name: z.string().trim().min(1, 'A name is required').max(120),
  type: z.enum(['NATIONAL', 'FESTIVAL', 'DECLARED', 'RESTRICTED']),
  isOptional: z
    .union([z.literal('on'), z.literal('')])
    .optional()
    .transform((value) => value === 'on'),
});

const copySchema = z.object({ fromCalendarId: uuidSchema, toCalendarId: uuidSchema });

const vacationSchema = z.object({
  calendarId: uuidSchema,
  name: z.string().trim().min(1, 'A name is required').max(120),
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
  appliesToCadre: z
    .union([z.enum(['TEACHING', 'NON_TEACHING']), z.literal('')])
    .optional()
    .transform((value) => (value === undefined || value === '' ? [] : [value])),
});

function invalid(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}

function revalidateCalendar(): void {
  revalidatePath('/calendar');
}

export async function createCalendarAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = createCalendarSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Some details need correcting.');

  const result = await createCalendar(actor.data, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateCalendar();
  return {
    status: 'success',
    message: `${result.data.name} created with the ASM-02 default pattern. Adjust it below if the working week differs.`,
  };
}

/**
 * Rebuilds the whole pattern from the form.
 *
 * Seven weekday rules plus one exception row per Saturday ticked as off. Sent
 * as a replacement rather than a patch, because a rule left behind from a
 * previous pattern is a weekly off nobody put there.
 */
export async function setWorkingPatternAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const calendarId = String(formData.get('calendarId') ?? '');
  if (!uuidSchema.safeParse(calendarId).success) return invalid('Choose a calendar.');

  const workingDays = new Set(formData.getAll('working').map((value) => Number(value)));
  const saturdaysOff = formData.getAll('saturdayOff').map((value) => Number(value));

  const rules: WorkingPatternRule[] = [];
  for (let dayOfWeek = 0; dayOfWeek <= 6; dayOfWeek += 1) {
    rules.push({ dayOfWeek, isWorking: workingDays.has(dayOfWeek), isHalfDay: false, weekOfMonth: null });
  }
  for (const occurrence of saturdaysOff) {
    rules.push({ dayOfWeek: 6, isWorking: false, isHalfDay: false, weekOfMonth: occurrence });
  }

  const result = await setWorkingPattern(actor.data, calendarId, rules);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateCalendar();
  const matchesDefault =
    workingDays.size === 6 && !workingDays.has(0) && saturdaysOff.length === 2 && saturdaysOff.includes(2) && saturdaysOff.includes(4);
  return {
    status: 'success',
    message: matchesDefault
      ? 'Pattern saved. This matches ASM-02, the assumption every earned-leave balance is built on.'
      : 'Pattern saved. This differs from ASM-02, so every earned-leave accrual from now on uses the new working-day base.',
  };
}

export async function addHolidayAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = addHolidaySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Some details need correcting.');

  const result = await addHolidays(actor.data, {
    calendarId: parsed.data.calendarId,
    holidays: [
      {
        date: parsed.data.date,
        name: parsed.data.name,
        type: parsed.data.type,
        isOptional: parsed.data.isOptional,
      },
    ],
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateCalendar();
  return {
    status: 'success',
    message:
      result.data === 0 ? 'That holiday was already recorded.' : `${parsed.data.name} added.`,
  };
}

export async function copyHolidaysAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = copySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Choose a calendar to copy from.');

  const result = await copyHolidaysFromYear(actor.data, parsed.data.fromCalendarId, parsed.data.toCalendarId);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateCalendar();
  return {
    status: 'success',
    message: `${result.data} holidays copied. Lunar festivals move — check Diwali, Holi and Good Friday before relying on this.`,
  };
}

export async function addDeclaredVacationAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = vacationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Some details need correcting.');

  const result = await addDeclaredVacation(actor.data, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateCalendar();
  return { status: 'success', message: `${parsed.data.name} recorded.` };
}

