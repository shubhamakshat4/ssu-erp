/**
 * Auth.js v5 wiring.
 *
 * The credentials provider is the proof-of-concept mechanism. Swapping to the
 * university's OIDC is a configuration change here — add the provider, drop the
 * credentials one — with nothing else in the codebase touched.
 *
 * Phase 3 implements `authorize` against `user_account` and role assignment.
 * Until that table exists there is no account to authenticate, so `authorize`
 * denies everything rather than pretending to succeed.
 */
import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';

import { getConfig } from '@/lib/config';

export const { handlers, signIn, signOut, auth } = NextAuth({
  secret: getConfig().AUTH_SECRET,
  // JWT rather than a database session: the credentials provider requires it,
  // and it keeps Phase 0 free of an auth-owned table.
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  trustHost: true,
  providers: [
    Credentials({
      name: 'Sri Sri University',
      credentials: {
        username: { label: 'Username', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      // Phase 3 replaces this with a lookup against user_account plus a
      // password verification, and records a LOGIN audit entry.
      authorize: () => null,
    }),
  ],
});
