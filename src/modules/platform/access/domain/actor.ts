/**
 * Who is doing something, and what they are allowed to do.
 *
 * Every use case takes an Actor. It is the single input that answers the two
 * questions every mutation must answer before it does anything: may you, and
 * whose name goes on the audit row.
 *
 * The org-unit scopes arrive *already expanded* to include descendants. That
 * expansion belongs to platform/organisation, and this module must not import
 * it — organisation depends on affiliation, which depends on access, so the
 * reverse edge would close a cycle. `src/lib/session.ts` is the composition
 * root that assembles the two.
 */
import type { PermissionCode, PermissionScope } from '@/modules/platform/access/domain/permissions';
import type { RoleGrant } from '@/modules/platform/access/domain/scope';

export interface Actor {
  /** `user_account.id`. Null for jobs and the seeder, which act as the system. */
  readonly userAccountId: string | null;
  /** The affiliation acting. Null for the system. Recorded on every audit row and domain event. */
  readonly affiliationId: string | null;
  readonly personId: string | null;
  readonly displayName: string;
  readonly permissions: ReadonlySet<PermissionCode>;
  readonly scopes: readonly PermissionScope[];
  /**
   * Roles held, by id. Document access is granted to roles rather than to
   * permissions — a POSH complaint is restricted to named roles, not to
   * everyone who can read documents — so the ids have to travel with the actor.
   */
  readonly roleIds: readonly string[];

  /**
   * The role grants behind those permissions. Absent on system and bootstrap
   * actors, which are deliberately unscoped.
   */
  readonly grants?: readonly RoleGrant[];
  /** Org unit id → that unit and every unit beneath it. Precomputed once per request. */
  readonly expandedUnits?: ReadonlyMap<string, readonly string[]>;

  /** Set when an administrator is inspecting another user's effective permissions. */
  readonly simulating?: { readonly userAccountId: string; readonly username: string } | undefined;

  /** Request metadata, carried through to the audit row. */
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly requestId?: string | null;
}

export function actorHolds(actor: Actor, permission: PermissionCode): boolean {
  return actor.permissions.has(permission);
}

/** True for the system actor and the pre-authentication bootstrap actor. */
export function isUnscopedActor(actor: Actor): boolean {
  return actor.grants === undefined;
}

/**
 * Every permission the actor holds that ends in `.unmask`.
 *
 * `maskEntity` takes a plain set of permission codes; this is the bridge, so
 * callers never assemble that set by hand and accidentally widen it.
 */
export function unmaskPermissionsOf(actor: Actor): ReadonlySet<string> {
  return new Set([...actor.permissions].filter((code) => code.endsWith('.unmask')));
}
