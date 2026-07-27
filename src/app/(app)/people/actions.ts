'use server';

/**
 * Server actions for identity and affiliation.
 *
 * Deliberately thin (CLAUDE.md guardrail 10): parse the form with a Zod schema
 * from `src/lib/contracts`, resolve the actor, delegate to a use case,
 * revalidate. No business logic lives here — every rule these forms enforce is
 * a pure function in a `domain/` folder, tested without a browser.
 */
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';

import type { FormState } from '@/components/action-form';
import {
  addAddressSchema,
  addAssignmentSchema,
  addIdentifierSchema,
  changeCategorySchema,
  changeEmploymentStatusSchema,
  closeAffiliationSchema,
  createAffiliationSchema,
  createPersonSchema,
} from '@/lib/contracts';
import { ERROR_CODES, isErr, type AppErrorDetail } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import type { Actor } from '@/modules/platform/access/api';
import {
  addAssignment,
  changeEmploymentCategory,
  changeEmploymentStatus,
  closeAffiliation,
  createAffiliation,
} from '@/modules/platform/affiliation/api';
import { addAddress, addIdentifier, createPerson } from '@/modules/platform/identity/api';

/** Turns Zod issues into the standard detail shape so forms render them identically. */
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

// ---------------------------------------------------------------------------

export async function createPersonAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createPersonSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await createPerson(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/people');
  return {
    status: 'success',
    message: `Created ${result.data.displayName}, university id ${result.data.universityId}.`,
  };
}

export async function createAffiliationAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(createAffiliationSchema, formData);
  if (!parsed.ok) return parsed.state;

  const { orgUnitId, designationId, gradeId, costCenterId, locationId, reportsToAffiliationId, ...affiliation } =
    parsed.data;

  const result = await createAffiliation(parsed.actor, {
    ...affiliation,
    initialAssignment: {
      assignmentType: 'PRIMARY',
      orgUnitId,
      designationId,
      gradeId,
      costCenterId,
      locationId,
      reportsToAffiliationId,
    },
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(`/people/${parsed.data.personId}`);
  return {
    status: 'success',
    message: `Affiliation opened${result.data.employeeNumber === null ? '' : `, employee number ${result.data.employeeNumber}`}.`,
  };
}

export async function addAssignmentAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(addAssignmentSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await addAssignment(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/people');
  return {
    status: 'success',
    message: `Assignment recorded from ${result.data.effectiveFrom.toISOString().slice(0, 10)}. The previous assignment has been closed, not overwritten.`,
  };
}

export async function changeEmploymentStatusAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(changeEmploymentStatusSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await changeEmploymentStatus(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/people');
  return {
    status: 'success',
    message: `Employment status is now ${result.data.status.toLowerCase().replace(/_/g, ' ')} from ${result.data.effectiveFrom.toISOString().slice(0, 10)}.`,
  };
}

export async function changeCategoryAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(changeCategorySchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await changeEmploymentCategory(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/people');
  return {
    status: 'success',
    message: `Category changed to ${result.data.employmentCategory.toLowerCase().replace(/_/g, ' ')}. One person, two category periods — the previous affiliation is closed, not replaced.`,
  };
}

export async function closeAffiliationAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(closeAffiliationSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await closeAffiliation(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/people');
  return { status: 'success', message: 'Affiliation closed.' };
}

export async function addIdentifierAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(addIdentifierSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await addIdentifier(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(`/people/${parsed.data.personId}`);
  return { status: 'success', message: 'Identifier recorded and encrypted.' };
}

export async function addAddressAction(_state: FormState, formData: FormData): Promise<FormState> {
  const parsed = await parse(addAddressSchema, formData);
  if (!parsed.ok) return parsed.state;

  const result = await addAddress(parsed.actor, parsed.data);
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath(`/people/${parsed.data.personId}`);
  return { status: 'success', message: 'Address recorded. The previous address of this type has been closed.' };
}
