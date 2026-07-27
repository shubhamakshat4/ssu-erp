/**
 * Who is doing something, and what they are allowed to do.
 *
 * Every use case takes an Actor. It is the single input that answers the two
 * questions every mutation must answer before it does anything: may you, and
 * whose name goes on the audit row.
 */
import type { PermissionCode, PermissionScope } from '@/modules/platform/access/domain/permissions';

export interface Actor {
  /** `user_account.id`. Null for jobs and the seeder, which act as the system. */
  readonly userAccountId: string | null;
  /** The affiliation acting. Null for the system. Recorded on every audit row and domain event. */
  readonly affiliationId: string | null;
  readonly personId: string | null;
  readonly displayName: string;
  readonly permissions: ReadonlySet<PermissionCode>;
  readonly scopes: readonly PermissionScope[];
  /** Request metadata, carried through to the audit row. */
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly requestId?: string | null;
}

export function actorHolds(actor: Actor, permission: PermissionCode): boolean {
  return actor.permissions.has(permission);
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
