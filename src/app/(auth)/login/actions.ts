'use server';

import { redirect } from 'next/navigation';
import { AuthError } from 'next-auth';

import { signIn, signOut } from '@/lib/auth';

/**
 * Signs in, returning the message to show on failure.
 *
 * Deliberately one message for every failure. The service distinguishes "no
 * such user" from "wrong password" internally for the audit log, but telling
 * the person at the keyboard which one it was hands an attacker a list of valid
 * usernames — and a university's usernames are guessable.
 */
export async function signInAction(_state: string | null, formData: FormData): Promise<string | null> {
  const username = String(formData.get('username') ?? '');
  const password = String(formData.get('password') ?? '');

  try {
    await signIn('credentials', { username, password, redirectTo: '/' });
  } catch (error) {
    // `signIn` throws a redirect on success; only an AuthError is a real failure.
    if (error instanceof AuthError) {
      return 'That username and password do not match.';
    }
    throw error;
  }

  return null;
}

export async function signOutAction(): Promise<void> {
  await signOut({ redirect: false });
  redirect('/login');
}
