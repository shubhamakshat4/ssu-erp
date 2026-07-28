'use server';

/**
 * Server actions for documents. Thin (CLAUDE.md guardrail 10): parse, resolve
 * the actor, delegate to a use case, revalidate.
 *
 * The file itself is not described by a Zod schema — it arrives as a `File` on
 * the FormData and is judged by the document module's own `validateUpload`,
 * which owns the size limit and the accepted types. Everything around it is
 * parsed here.
 */
import { revalidatePath } from 'next/cache';

import type { FormState } from '@/components/action-form';
import { uploadDocumentSchema } from '@/lib/contracts';
import { ERROR_CODES, isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { MAX_FILE_BYTES, uploadDocument } from '@/modules/platform/document/api';

function failed(message: string): FormState {
  return { status: 'error', error: { code: ERROR_CODES.VALIDATION_FAILED, message } };
}

export async function uploadDocumentAction(_state: FormState, formData: FormData): Promise<FormState> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return { status: 'error', error: actor.error };

  const parsed = uploadDocumentSchema.safeParse(Object.fromEntries(formData));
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

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return failed('Choose a file to upload.');
  if (file.size > MAX_FILE_BYTES) {
    return failed(
      `That file is ${String(Math.round(file.size / 1024))} KB. The limit is ${String(MAX_FILE_BYTES / 1024 / 1024)} MB while files live in Postgres.`,
    );
  }

  const result = await uploadDocument(actor.data, {
    ownerType: parsed.data.ownerType,
    ownerId: parsed.data.ownerId,
    category: parsed.data.category,
    fileName: file.name,
    mimeType: file.type,
    bytes: Buffer.from(await file.arrayBuffer()),
    validFrom: parsed.data.validFrom,
    expiresOn: parsed.data.expiresOn,
    isConfidential: parsed.data.isConfidential,
  });
  if (isErr(result)) return { status: 'error', error: result.error };

  revalidatePath('/documents');
  revalidatePath('/leave/apply');

  return {
    status: 'success',
    message:
      result.data.version === 1
        ? `Uploaded. Its id is ${result.data.id}.`
        : `Uploaded as version ${String(result.data.version)}. Version ${String(result.data.version - 1)} stays readable — a certificate is evidence of what was submitted at the time.`,
  };
}
