/**
 * The composition root for the request actor.
 *
 * Assembling an Actor needs two modules: platform/access for the role grants,
 * and platform/organisation to expand an org-unit scope to include its
 * descendants. Organisation already depends on affiliation, which depends on
 * access — so access cannot import organisation without closing a cycle.
 *
 * `src/lib` is outside the module tree and may import any module's `api/`,
 * which makes it the right place to compose the two. Modules stay acyclic;
 * `pnpm verify:boundaries` asserts it.
 */
import { cache } from 'react';

import { auth } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import {
  ALL_PERMISSIONS,
  loadRoleGrants,
  type Actor,
  type PermissionCode,
  type RoleGrant,
} from '@/modules/platform/access/api';
import { getActiveAffiliationsForPerson } from '@/modules/platform/affiliation/api';
import { getDescendantUnitIds } from '@/modules/platform/organisation/api';

export const BOOTSTRAP_ACTOR_NAME = 'System (pre-authentication bootstrap)';

/**
 * The actor for jobs, the seeder and tests.
 *
 * Holds every permission and no grants, which `scopeFor` reads as unscoped.
 * Distinct from a signed-in actor so that "a job did this" stays tellable apart
 * in the audit log.
 */
export function systemActor(overrides: Partial<Actor> = {}): Actor {
  return {
    userAccountId: null,
    affiliationId: null,
    personId: null,
    displayName: 'System',
    permissions: new Set<PermissionCode>(ALL_PERMISSIONS),
    scopes: [{ type: 'GLOBAL', id: null }],
    roleIds: [],
    ipAddress: null,
    userAgent: null,
    requestId: null,
    ...overrides,
  };
}

/** Expands every org-unit grant to that unit and everything beneath it. */
async function expandUnits(
  actor: Actor,
  grants: readonly RoleGrant[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const expanded = new Map<string, readonly string[]>();

  for (const grant of grants) {
    if (grant.scopeType !== 'ORG_UNIT' || grant.scopeId === null || expanded.has(grant.scopeId)) continue;
    const descendants = await getDescendantUnitIds(actor, grant.scopeId);
    // A failure here must narrow, not widen: fall back to the unit alone.
    expanded.set(grant.scopeId, isErr(descendants) ? [grant.scopeId] : descendants.data);
  }

  return expanded;
}

/** Builds a fully-scoped actor from a user account id. */
export async function buildActor(
  account: { id: string; personId: string; username: string; displayName?: string },
  metadata: Pick<Actor, 'ipAddress' | 'userAgent' | 'requestId'> = {},
): Promise<Actor> {
  const grants = await loadRoleGrants(account.id);
  const permissions = new Set<PermissionCode>(grants.flatMap((grant) => grant.permissions));

  // Expansion needs org-unit read access, which the user may not hold; it runs
  // as the system so a HOD's scope resolves even though they cannot browse the
  // whole tree themselves.
  const expandedUnits = await expandUnits(systemActor(), grants);

  return {
    userAccountId: account.id,
    affiliationId: null,
    personId: account.personId,
    displayName: account.displayName ?? account.username,
    permissions,
    scopes: grants.map((grant) => ({ type: grant.scopeType, id: grant.scopeId })),
    roleIds: [...new Set(grants.map((grant) => grant.roleId))],
    grants,
    expandedUnits,
    ipAddress: metadata.ipAddress ?? null,
    userAgent: metadata.userAgent ?? null,
    requestId: metadata.requestId ?? null,
  };
}

async function requestMetadata(): Promise<Pick<Actor, 'ipAddress' | 'userAgent'>> {
  try {
    const { headers } = await import('next/headers');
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

/**
 * The actor for the current request.
 *
 * Memoised per request by `cache`, so a page that calls three services does not
 * load role grants three times.
 *
 * Before Phase 3 this returned a bootstrap actor holding everything. It now
 * reads the session, and the bootstrap path survives only where there is no
 * user account at all — a brand new database, where somebody has to be able to
 * reach the screens to create the first one. That path is refused outright on a
 * production deployment.
 */
export const getCurrentActor = cache(async (): Promise<Result<Actor>> => {
  const session = await auth();
  const userAccountId = session?.user?.id;
  const personId = session?.user?.personId;

  if (typeof userAccountId === 'string' && typeof personId === 'string') {
    return ok(
      await buildActor(
        { id: userAccountId, personId, username: session?.user?.name ?? 'user' },
        await requestMetadata(),
      ),
    );
  }

  if (getConfig().APP_ENV === 'production') {
    return err(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
  }

  // Not signed in, outside production. Allowed only while no account exists —
  // otherwise the sign-in screen would be decorative.
  const { hasAnyUserAccount } = await import('@/modules/platform/access/api');
  if (await hasAnyUserAccount()) {
    return err(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
  }

  return ok(
    systemActor({
      displayName: BOOTSTRAP_ACTOR_NAME,
      ...(await requestMetadata()),
    }),
  );
});

/**
 * The signed-in person's own affiliation.
 *
 * An Actor is assembled from a user account, which belongs to a *person* — but
 * leave is applied for, and approvals are addressed to, an *affiliation*. Every
 * screen that says "mine" has to make that crossing, and it must make it the
 * same way business/leave does internally, or an approver would act as one
 * affiliation while their queue was drawn for another.
 *
 * A person with two concurrent affiliations is answered with the first, which
 * is what leave already assumes. Choosing between them is a Release 2 question
 * and wants a real answer rather than a different guess in each screen.
 */
export const getOwnAffiliationId = cache(async (): Promise<string | null> => {
  const actor = await getCurrentActor();
  if (isErr(actor) || actor.data.personId === null) return null;

  const result = await getActiveAffiliationsForPerson(actor.data, actor.data.personId);
  if (isErr(result)) return null;
  return result.data[0]?.id ?? null;
});
