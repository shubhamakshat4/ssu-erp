/**
 * platform/access — Roles, permissions, scoped assignment, authorisation
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Phase 1 provides the permission registry, the Actor and the check. Phase 3
 * adds the tables, sign-in, scoped role assignment and the `can()` query that
 * applies org scoping inside the query rather than after it.
 */
export { requirePermission, requireSelfOrPermission } from '@/modules/platform/access/application/authorise';
export {
  BOOTSTRAP_ACTOR_NAME,
  getCurrentActor,
  systemActor,
} from '@/modules/platform/access/application/current-actor';
export { actorHolds, unmaskPermissionsOf, type Actor } from '@/modules/platform/access/domain/actor';
export {
  ALL_PERMISSIONS,
  PERMISSIONS,
  SCOPE_TYPES,
  type PermissionCode,
  type PermissionScope,
  type ScopeType,
} from '@/modules/platform/access/domain/permissions';
