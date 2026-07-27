import { ERROR_CODES, err, ok, type Result } from '@/lib/result';
import type { Tx } from '@/lib/unit-of-work';
import type { Actor } from '@/modules/platform/access/domain/actor';
import { isUnscopedActor } from '@/modules/platform/access/domain/actor';
import type { PermissionCode } from '@/modules/platform/access/domain/permissions';
import {
  isGrantActive,
  resolveScope,
  scopeAdmits,
  type RoleGrant,
  type VisibilityScope,
} from '@/modules/platform/access/domain/scope';
import { loadGrantsFor } from '@/modules/platform/access/infrastructure/access.repository';

/**
 * Loads a user's live role grants.
 *
 * Assignments outside their validity window are dropped here rather than in the
 * query, so a delegation that expired yesterday stops granting today without a
 * scheduled job having to revoke it.
 */
export async function loadRoleGrants(
  userAccountId: string,
  asOf: Date = new Date(),
  tx?: Tx,
): Promise<readonly RoleGrant[]> {
  const assignments = await loadGrantsFor(userAccountId, tx);

  return assignments
    .filter((assignment) => isGrantActive(assignment, asOf))
    .filter((assignment) => assignment.role.status === 'ACTIVE' && assignment.role.deletedAt === null)
    .map((assignment) => ({
      roleId: assignment.role.id,
      roleCode: assignment.role.code,
      permissions: assignment.role.permissions.map((row) => row.permission.code as PermissionCode),
      scopeType: assignment.scopeType,
      scopeId: assignment.scopeId,
    }));
}

export interface AuthorisationContext {
  readonly orgUnitId?: string | null;
  readonly legalEntityId?: string | null;
  readonly personId?: string | null;
}

/**
 * How widely the actor may exercise a permission.
 *
 * Synchronous, because the org-unit expansion the caller needs is already on
 * the actor. A permission check that has to await a database round trip is a
 * permission check somebody will be tempted to skip.
 */
export function scopeFor(actor: Actor, permission: PermissionCode): VisibilityScope {
  if (isUnscopedActor(actor)) {
    return actor.permissions.has(permission) ? { kind: 'all' } : { kind: 'none' };
  }

  return resolveScope(actor.grants ?? [], permission, (unitId) => actor.expandedUnits?.get(unitId) ?? [unitId]);
}

/**
 * The one function that answers authorisation (Phase 3 rule).
 *
 * `context` narrows the question from "may you do this at all" to "may you do
 * this to *that* record". Omitting it asks the broad question, which is what a
 * list screen wants before it applies a scope filter to the query.
 */
export function can(actor: Actor, permission: PermissionCode, context?: AuthorisationContext): boolean {
  if (!actor.permissions.has(permission)) return false;
  if (context === undefined) return true;

  return scopeAdmits(scopeFor(actor, permission), {
    orgUnitId: context.orgUnitId ?? null,
    legalEntityId: context.legalEntityId ?? null,
    isSelf: context.personId != null && context.personId === actor.personId,
  });
}

/**
 * Asserts a permission over a specific record.
 *
 * This is what turns "paste another department's URL into the address bar" into
 * a refusal rather than a page of somebody else's data. The two failures are
 * deliberately different codes: not having the permission at all, and having it
 * but not over this record.
 */
export function requireScoped(
  actor: Actor,
  permission: PermissionCode,
  context: AuthorisationContext,
): Result<void> {
  if (!actor.permissions.has(permission)) {
    return err(ERROR_CODES.PERMISSION_DENIED, 'You do not have permission to do that.', [
      { message: `requires ${permission}` },
    ]);
  }

  if (can(actor, permission, context)) return ok(undefined);

  return err(ERROR_CODES.OUT_OF_SCOPE, 'That record is outside the part of the university you can see.');
}
