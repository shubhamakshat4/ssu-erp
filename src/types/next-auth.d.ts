/**
 * Session and token shape.
 *
 * The session carries identity only — who you are, not what you may do.
 * Permissions are resolved per request in `src/lib/session.ts`, so revoking a
 * role takes effect immediately rather than whenever the token expires.
 */
import 'next-auth';
import 'next-auth/jwt';

declare module 'next-auth' {
  interface Session {
    user: {
      id?: string;
      /** `person.id`. Lets a screen answer "is this my own record?" without a lookup. */
      personId?: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
    };
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    uid?: string;
    personId?: string;
  }
}
