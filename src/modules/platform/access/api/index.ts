/**
 * platform/access — Roles, permissions, scoped assignment, authorisation
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Note what is *not* here: building the request Actor. That needs
 * platform/organisation to expand an org-unit scope to its descendants, and
 * organisation already depends on affiliation which depends on this module.
 * `src/lib/session.ts` composes the two instead, and exports `getCurrentActor`
 * and `systemActor`.
 */
export {
  assignRole,
  authenticate,
  createUserAccount,
  getEffectiveGrants,
  getPermissions,
  getPersonIdsWithRole,
  getRoles,
  getUserAccountForPerson,
  getUserAccounts,
  revokeRole,
  setPassword,
  setRolePermissions,
  setUserAccountStatus,
  type AssignRoleInput,
  type AuthenticatedUser,
  type CreateUserAccountInput,
  type RoleView,
  type UserAccountView,
} from '@/modules/platform/access/application/account.service';

export {
  can,
  loadRoleGrants,
  requireScoped,
  scopeFor,
  type AuthorisationContext,
} from '@/modules/platform/access/application/authorisation.service';

export { hasAnyUserAccount } from '@/modules/platform/access/application/bootstrap';

export { requirePermission, requireSelfOrPermission } from '@/modules/platform/access/application/authorise';

export {
  actorHolds,
  isUnscopedActor,
  unmaskPermissionsOf,
  type Actor,
} from '@/modules/platform/access/domain/actor';

export {
  ALL_PERMISSIONS,
  PERMISSIONS,
  SCOPE_TYPES,
  type PermissionCode,
  type PermissionScope,
  type ScopeType,
} from '@/modules/platform/access/domain/permissions';

export { ROLE_CODES, ROLE_DEFINITIONS, type RoleCode } from '@/modules/platform/access/domain/roles';

export {
  describeScope,
  isGrantActive,
  resolveScope,
  scopeAdmits,
  type RoleGrant,
  type VisibilityScope,
} from '@/modules/platform/access/domain/scope';
