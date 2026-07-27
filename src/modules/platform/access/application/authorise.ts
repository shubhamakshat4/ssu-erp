import { ERROR_CODES, err, ok, type Result } from '@/lib/result';
import { actorHolds, type Actor } from '@/modules/platform/access/domain/actor';
import type { PermissionCode } from '@/modules/platform/access/domain/permissions';

/**
 * The authorisation check. Every action calls this before doing anything else.
 *
 * Returns a Result rather than throwing so the caller cannot forget to handle
 * the denial — an unhandled throw becomes a 500 and looks like a bug, whereas
 * an unhandled Result fails to typecheck.
 */
export function requirePermission(actor: Actor, permission: PermissionCode): Result<void> {
  if (actor.userAccountId === null && actor.affiliationId === null && actor.permissions.size === 0) {
    return err(ERROR_CODES.UNAUTHENTICATED, 'You are not signed in.');
  }

  if (!actorHolds(actor, permission)) {
    return err(ERROR_CODES.PERMISSION_DENIED, 'You do not have permission to do that.', [
      { message: `requires ${permission}` },
    ]);
  }

  return ok(undefined);
}

/**
 * Checks a permission against a specific record's owner.
 *
 * An employee holding only the SELF scope may read their own record and no
 * other. Phase 3 generalises this to org-unit scoping applied inside the query;
 * this covers the one case Phase 1 screens need.
 */
export function requireSelfOrPermission(
  actor: Actor,
  permission: PermissionCode,
  subjectPersonId: string,
): Result<void> {
  if (actor.personId !== null && actor.personId === subjectPersonId) return ok(undefined);
  return requirePermission(actor, permission);
}
