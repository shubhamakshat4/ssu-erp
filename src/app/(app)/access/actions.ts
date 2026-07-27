'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import type { FormState } from '@/components/action-form';
import { calendarDateSchema, uuidSchema } from '@/lib/contracts';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  assignRole,
  revokeRole,
  setRolePermissions,
  setUserAccountStatus,
} from '@/modules/platform/access/api';

const assignRoleSchema = z.object({
  userAccountId: uuidSchema,
  roleCode: z.string().trim().min(1),
  scopeType: z.enum(['GLOBAL', 'LEGAL_ENTITY', 'ORG_UNIT', 'SELF']),
  scopeId: z
    .union([uuidSchema, z.literal('')])
    .optional()
    .transform((value) => (value === undefined || value === '' ? null : value)),
  validFrom: calendarDateSchema,
});

const statusSchema = z.object({
  userAccountId: uuidSchema,
  status: z.enum(['ACTIVE', 'SUSPENDED', 'LOCKED', 'DISABLED']),
});

function invalid(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}

export async function assignRoleAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = assignRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Some details need correcting.');

  const result = await assignRole(actor.data, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/access');
  return { status: 'success', message: 'Role assigned. It takes effect on the user’s next request.' };
}

export async function revokeRoleAction(formData: FormData): Promise<void> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return;

  const assignmentId = String(formData.get('assignmentId') ?? '');
  if (assignmentId === '') return;

  // Soft-deleted, not removed: the record of the role having been held survives.
  await revokeRole(actor.data, assignmentId);
  revalidatePath('/access');
}

export async function setUserStatusAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = statusSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid('Some details need correcting.');

  const result = await setUserAccountStatus(actor.data, parsed.data.userAccountId, parsed.data.status);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/access');
  return { status: 'success', message: `Account is now ${parsed.data.status.toLowerCase()}.` };
}

export async function setRolePermissionsAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const roleId = String(formData.get('roleId') ?? '');
  if (!uuidSchema.safeParse(roleId).success) return invalid('Choose a role.');

  const permissionIds = formData.getAll('permissionIds').map(String).filter((id) => id !== '');

  const result = await setRolePermissions(actor.data, roleId, permissionIds);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/access');
  return {
    status: 'success',
    message: `Role now carries ${permissionIds.length} permission${permissionIds.length === 1 ? '' : 's'}.`,
  };
}
