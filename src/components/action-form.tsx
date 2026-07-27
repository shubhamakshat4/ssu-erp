'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';

import { Button } from '@/components/ui/button';
import type { AppError } from '@/lib/result';

/**
 * The state a server action hands back to a form.
 *
 * Errors reach the user as the sentence the domain wrote, plus the field-level
 * details. Validation messages cite the rule in plain language rather than an
 * error code, because the person reading them is an HR executive, not a
 * developer.
 */
export type FormState =
  | { readonly status: 'idle' }
  | { readonly status: 'success'; readonly message: string }
  | { readonly status: 'error'; readonly error: AppError };

export const IDLE: FormState = { status: 'idle' };

export type FormAction = (state: FormState, formData: FormData) => Promise<FormState>;

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Saving…' : label}
    </Button>
  );
}

export function ActionForm({
  action,
  submitLabel,
  children,
}: {
  action: FormAction;
  submitLabel: string;
  children: React.ReactNode;
}) {
  const [state, dispatch] = useActionState(action, IDLE);

  return (
    <form action={dispatch} className="space-y-4">
      {state.status === 'error' && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          <p className="font-medium">{state.error.message}</p>
          {state.error.details !== undefined && state.error.details.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {state.error.details.map((detail, index) => (
                <li key={`${detail.field ?? 'general'}-${index}`}>
                  {detail.field !== undefined && <span className="font-medium">{detail.field}: </span>}
                  {detail.message}
                  {detail.clause !== undefined && (
                    <span className="text-muted-foreground"> ({detail.clause})</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {state.status === 'success' && (
        <div role="status" className="rounded-md border border-green-600/30 bg-green-50 px-4 py-3 text-sm text-green-900">
          {state.message}
        </div>
      )}

      {children}

      <SubmitButton label={submitLabel} />
    </form>
  );
}
