'use server';

/**
 * Server actions for organisation. Thin (CLAUDE.md guardrail 10): parse,
 * resolve the actor, delegate to a use case, revalidate.
 */
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';

import type { FormState } from '@/components/action-form';
import {
  createCostCenterSchema,
  createDesignationSchema,
  createGradeSchema,
  createLocationSchema,
  createOrgUnitSchema,
  renameOrgUnitSchema,
  reparentOrgUnitSchema,
  setOrgUnitStatusSchema,
  setUnitHeadSchema,
  updateDesignationSchema,
} from '@/lib/contracts';
import { ERROR_CODES, isErr, type AppError, type AppErrorDetail } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import type { Actor } from '@/modules/platform/access/api';
import {
  createCostCenter,
  createDesignation,
  createGrade,
  createLocation,
  createOrgUnit,
  renameOrgUnit,
  reparentOrgUnit,
  setOrgUnitStatus,
  setUnitHead,
  updateDesignation,
} from '@/modules/platform/organisation/api';

function detailsFrom(error: z.ZodError): AppErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || undefined,
    message: issue.message,
  }));
}

type Parsed<T> = { ok: true; actor: Actor; data: T } | { ok: false; state: FormState };

async function parse<S extends z.ZodType>(schema: S, formData: FormData): Promise<Parsed<z.output<S>>> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { ok: false, state: { status: 'error', error: actor.error } };

  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return {
      ok: false,
      state: {
        status: 'error',
        error: {
          code: ERROR_CODES.VALIDATION_FAILED,
          message: 'Some details need correcting.',
          details: detailsFrom(parsed.error),
        },
      },
    };
  }

  return { ok: true, actor: actor.data, data: parsed.data };
}

const REVALIDATE = ['/organisation', '/organisation/designations', '/organisation/masters', '/people'];

function revalidateOrganisation(): void {
  for (const path of REVALIDATE) revalidatePath(path);
}

// ---------------------------------------------------------------------------

export async function createOrgUnitAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createOrgUnitSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createOrgUnit(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: `${result.data.name} created.` };
}

export async function renameOrgUnitAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(renameOrgUnitSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await renameOrgUnit(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return {
    status: 'success',
    message: `Renamed to ${result.data.name}. A report run for an earlier date still shows the previous name.`,
  };
}

export async function setUnitHeadAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(setUnitHeadSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await setUnitHead(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: 'Unit head recorded, effective from the date given.' };
}

export async function setOrgUnitStatusAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(setOrgUnitStatusSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await setOrgUnitStatus(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return {
    status: 'success',
    message: `${result.data.name} is now ${result.data.status.toLowerCase()}.`,
  };
}

/**
 * Reparenting, called directly by the tree rather than through a form.
 *
 * Returns the Result rather than a FormState because the tree reports the
 * outcome inline next to the node the user just dragged.
 */
export async function moveOrgUnitAction(
  unitId: string,
  newParentId: string | null,
): Promise<{ ok: true } | { ok: false; error: AppError }> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { ok: false, error: actor.error };

  const parsed = reparentOrgUnitSchema.safeParse({
    orgUnitId: unitId,
    newParentId: newParentId ?? '',
    // A drag records the move as taking effect today. A backdated
    // reorganisation goes through the unit's own form, where a date is asked for.
    effectiveFrom: new Date().toISOString().slice(0, 10),
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: ERROR_CODES.VALIDATION_FAILED,
        message: 'That move is not valid.',
        details: detailsFrom(parsed.error),
      },
    };
  }

  const result = await reparentOrgUnit(actor.data, parsed.data);
  if (isErr(result)) return { ok: false, error: result.error };

  revalidateOrganisation();
  return { ok: true };
}

export async function reparentOrgUnitAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(reparentOrgUnitSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await reparentOrgUnit(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: `${result.data.name} moved. Its previous position is kept in history.` };
}

export async function createDesignationAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createDesignationSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createDesignation(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: `${result.data.name} created.` };
}

export async function setApprovingAuthorityAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(updateDesignationSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await updateDesignation(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return {
    status: 'success',
    message: `Approving authority updated for ${result.data.name} (Leave Policy 3.3).`,
  };
}

export async function createGradeAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createGradeSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createGrade(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: `${result.data.name} created.` };
}

export async function createCostCenterAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createCostCenterSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createCostCenter(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: `${result.data.name} created.` };
}

export async function createLocationAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createLocationSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createLocation(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidateOrganisation();
  return { status: 'success', message: `${result.data.name} created.` };
}
