import { headers } from 'next/headers';

import { getConfig } from '@/lib/config';
import { ERROR_CODES, err, ok, type Result } from '@/lib/result';
import type { Actor } from '@/modules/platform/access/domain/actor';
import { ALL_PERMISSIONS, type PermissionCode } from '@/modules/platform/access/domain/permissions';

/**
 * The actor for the current request.
 *
 * Phase 3 implements this against the Auth.js session and the user's scoped
 * role assignments. Until `user_account` exists there is nobody to sign in as,
 * so this returns a clearly-labelled bootstrap actor that holds every
 * permission — and only outside a production deployment.
 *
 * The signature is the one Phase 3 will keep, so replacing the body changes
 * nothing at the call sites. The bootstrap actor is visible in every audit row
 * it produces, which is the point: it should be obvious in the audit log which
 * records predate real authentication.
 */

export const BOOTSTRAP_ACTOR_NAME = 'System (pre-authentication bootstrap)';

async function requestMetadata(): Promise<Pick<Actor, 'ipAddress' | 'userAgent'>> {
  try {
    const incoming = await headers();
    return {
      ipAddress: incoming.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
      userAgent: incoming.get('user-agent'),
    };
  } catch {
    // Outside a request scope — a job, the seeder, a test.
    return { ipAddress: null, userAgent: null };
  }
}

export async function getCurrentActor(): Promise<Result<Actor>> {
  if (getConfig().APP_ENV === 'production') {
    return err(
      ERROR_CODES.UNAUTHENTICATED,
      'Authentication is not available yet. Phase 3 implements sign-in; until then this deployment is closed.',
    );
  }

  return ok({
    userAccountId: null,
    affiliationId: null,
    personId: null,
    displayName: BOOTSTRAP_ACTOR_NAME,
    permissions: new Set<PermissionCode>(ALL_PERMISSIONS),
    scopes: [{ type: 'GLOBAL', id: null }],
    ...(await requestMetadata()),
    requestId: null,
  });
}

/**
 * The actor for jobs, the seeder and tests.
 *
 * Holds every permission and no identity. Distinct from the bootstrap actor so
 * that "a job did this" and "nobody was signed in" stay tellable apart in the
 * audit log.
 */
export function systemActor(overrides: Partial<Actor> = {}): Actor {
  return {
    userAccountId: null,
    affiliationId: null,
    personId: null,
    displayName: 'System',
    permissions: new Set<PermissionCode>(ALL_PERMISSIONS),
    scopes: [{ type: 'GLOBAL', id: null }],
    ipAddress: null,
    userAgent: null,
    requestId: null,
    ...overrides,
  };
}
