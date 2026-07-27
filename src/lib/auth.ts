/**
 * Auth.js v5 wiring.
 *
 * The credentials provider is the proof-of-concept mechanism. Swapping to the
 * university's OIDC is a change here and nowhere else — add the provider, drop
 * the credentials one — because every screen reads the actor through
 * `src/lib/session.ts` rather than the session directly.
 *
 * The JWT carries only the user account id and person id. Permissions are
 * resolved per request from the database, so revoking a role takes effect on
 * the next request rather than when the token happens to expire.
 */
import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';

import { getConfig } from '@/lib/config';
import { isErr } from '@/lib/result';
import { authenticate } from '@/modules/platform/access/api';

export const { handlers, signIn, signOut, auth } = NextAuth({
  secret: getConfig().AUTH_SECRET,
  session: { strategy: 'jwt' },
  pages: { signIn: '/login', error: '/login' },
  trustHost: true,
  providers: [
    Credentials({
      name: 'Sri Sri University',
      credentials: {
        username: { label: 'Username', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: async (credentials) => {
        const username = typeof credentials?.username === 'string' ? credentials.username : '';
        const password = typeof credentials?.password === 'string' ? credentials.password : '';
        if (username === '' || password === '') return null;

        // The service records the LOGIN audit row and the lockout counter; this
        // only translates its Result into what Auth.js expects.
        const result = await authenticate(username, password);
        if (isErr(result)) return null;

        return {
          id: result.data.userAccountId,
          name: result.data.username,
          personId: result.data.personId,
        };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user !== undefined) {
        token.uid = user.id;
        token.personId = (user as { personId?: string }).personId;
      }
      return token;
    },
    session({ session, token }) {
      if (typeof token.uid === 'string') session.user.id = token.uid;
      if (typeof token.personId === 'string') session.user.personId = token.personId;
      return session;
    },
  },
});
