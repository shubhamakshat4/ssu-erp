'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';

import { Field, TextInput } from '@/components/field';
import { Button } from '@/components/ui/button';

import { signInAction } from './actions';

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" className="w-full" disabled={pending}>
      {pending ? 'Signing in…' : 'Sign in'}
    </Button>
  );
}

export function LoginForm({ failed }: { failed: boolean }) {
  const [state, dispatch] = useActionState(signInAction, failed ? 'That username and password do not match.' : null);

  return (
    <form action={dispatch} className="space-y-4">
      {state !== null && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          {state}
        </div>
      )}

      <Field label="Username" htmlFor="username">
        <TextInput id="username" name="username" autoComplete="username" required />
      </Field>

      <Field label="Password" htmlFor="password">
        <TextInput id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>

      <Submit />
    </form>
  );
}
