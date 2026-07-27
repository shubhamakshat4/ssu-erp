/**
 * Scope resolution. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * A permission answers "may you do this at all". A scope answers "to whom".
 * Both have to be true, and the scope has to be applied *inside* the query
 * (Phase 3 rule): a HOD who can page through the whole university and have rows
 * removed on the way out still learns the total, and one missed filter leaks
 * the rows themselves.
 *
 * These functions compute the filter; the repository applies it.
 */
import type { PermissionCode, ScopeType } from '@/modules/platform/access/domain/permissions';

export interface RoleGrant {
  readonly roleId: string;
  readonly roleCode: string;
  readonly permissions: readonly PermissionCode[];
  readonly scopeType: ScopeType;
  /** Legal entity or org unit id. Null for GLOBAL and SELF. */
  readonly scopeId: string | null;
}

/**
 * What a caller may see, for one permission.
 *
 * `kind` is deliberately explicit rather than a nullable list, so a caller
 * cannot mistake "no restriction" for "restricted to nothing" — the difference
 * between showing the whole university and showing an empty screen.
 */
export type VisibilityScope =
  | { readonly kind: 'none' }
  | { readonly kind: 'all' }
  | { readonly kind: 'self' }
  | { readonly kind: 'orgUnits'; readonly unitIds: readonly string[] }
  | { readonly kind: 'legalEntities'; readonly legalEntityIds: readonly string[] };

/** True when any grant carries the permission, whatever its scope. */
export function holdsPermission(grants: readonly RoleGrant[], permission: PermissionCode): boolean {
  return grants.some((grant) => grant.permissions.includes(permission));
}

/**
 * Resolves how widely a permission may be exercised.
 *
 * Scopes combine by *widening*: someone who is both a HOD of one department and
 * a Dean over a school sees the union, not the intersection. GLOBAL beats
 * everything, and SELF is the narrowest thing that is still not nothing.
 *
 * `expandUnit` turns each org-unit scope into that unit and its descendants —
 * supplied by the caller because organisation owns the hierarchy and this
 * module must not read its tables.
 */
export function resolveScope(
  grants: readonly RoleGrant[],
  permission: PermissionCode,
  expandUnit: (unitId: string) => readonly string[],
): VisibilityScope {
  const relevant = grants.filter((grant) => grant.permissions.includes(permission));
  if (relevant.length === 0) return { kind: 'none' };

  if (relevant.some((grant) => grant.scopeType === 'GLOBAL')) return { kind: 'all' };

  const unitIds = new Set<string>();
  for (const grant of relevant) {
    if (grant.scopeType !== 'ORG_UNIT' || grant.scopeId === null) continue;
    for (const id of expandUnit(grant.scopeId)) unitIds.add(id);
  }
  if (unitIds.size > 0) return { kind: 'orgUnits', unitIds: [...unitIds] };

  const entityIds = new Set<string>();
  for (const grant of relevant) {
    if (grant.scopeType === 'LEGAL_ENTITY' && grant.scopeId !== null) entityIds.add(grant.scopeId);
  }
  if (entityIds.size > 0) return { kind: 'legalEntities', legalEntityIds: [...entityIds] };

  // Only SELF grants remain.
  return { kind: 'self' };
}

/** True when a role assignment is in force on a date. */
export function isGrantActive(
  assignment: { validFrom: Date; validTo: Date | null },
  asOf: Date = new Date(),
): boolean {
  const day = Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
  const from = Date.UTC(
    assignment.validFrom.getUTCFullYear(),
    assignment.validFrom.getUTCMonth(),
    assignment.validFrom.getUTCDate(),
  );
  if (day < from) return false;
  if (assignment.validTo === null) return true;
  const to = Date.UTC(
    assignment.validTo.getUTCFullYear(),
    assignment.validTo.getUTCMonth(),
    assignment.validTo.getUTCDate(),
  );
  return day <= to;
}

/**
 * Whether a scope admits a specific record.
 *
 * The list query filters in SQL; this is the check for a record fetched by id,
 * which is how someone tries another department's record by pasting a URL.
 */
export function scopeAdmits(
  scope: VisibilityScope,
  subject: { orgUnitId?: string | null; legalEntityId?: string | null; isSelf?: boolean },
): boolean {
  switch (scope.kind) {
    case 'none':
      return false;
    case 'all':
      return true;
    case 'self':
      return subject.isSelf === true;
    case 'orgUnits':
      if (subject.isSelf === true) return true;
      return subject.orgUnitId != null && scope.unitIds.includes(subject.orgUnitId);
    case 'legalEntities':
      if (subject.isSelf === true) return true;
      return subject.legalEntityId != null && scope.legalEntityIds.includes(subject.legalEntityId);
  }
}

/** Human-readable summary, for the "view as" screen and for denial messages. */
export function describeScope(scope: VisibilityScope): string {
  switch (scope.kind) {
    case 'none':
      return 'nothing';
    case 'all':
      return 'the whole university';
    case 'self':
      return 'their own record only';
    case 'orgUnits':
      return `${scope.unitIds.length} org unit${scope.unitIds.length === 1 ? '' : 's'} and their sub-units`;
    case 'legalEntities':
      return `${scope.legalEntityIds.length} legal entit${scope.legalEntityIds.length === 1 ? 'y' : 'ies'}`;
  }
}
