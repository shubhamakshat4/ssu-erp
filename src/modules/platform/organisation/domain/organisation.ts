/**
 * Organisation rules. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * The hierarchy is of arbitrary depth, which makes two things load-bearing:
 * cycles must be impossible, and every question about "where does this sit"
 * must be answerable as of a date rather than only as of now.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { ERROR_CODES, err, ok, type AppErrorDetail, type Result } from '@/lib/result';

export const ORG_UNIT_TYPES = [
  'UNIVERSITY',
  'CAMPUS',
  'SCHOOL',
  'DEPARTMENT',
  'SUB_DEPARTMENT',
  'SECTION',
] as const;
export type OrgUnitType = (typeof ORG_UNIT_TYPES)[number];

export const ORG_UNIT_CHANGE_REASONS = [
  'CREATION',
  'RENAME',
  'REPARENT',
  'HEAD_CHANGE',
  'REORGANISATION',
] as const;
export type OrgUnitChangeReason = (typeof ORG_UNIT_CHANGE_REASONS)[number];

export const LOCATION_TYPES = ['CAMPUS', 'BUILDING', 'FLOOR', 'OFFICE'] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

export const MASTER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type MasterStatus = (typeof MASTER_STATUSES)[number];

/** The minimum a unit needs to expose for the tree rules to work on it. */
export interface UnitNode {
  readonly id: string;
  readonly parentId: string | null;
}

// ---------------------------------------------------------------------------
// Cycles
// ---------------------------------------------------------------------------

/**
 * The chain of ancestors above a unit, nearest first.
 *
 * Defensive against a cycle that already exists in the data: it stops rather
 * than looping. A caller that needs to know whether it stopped early should use
 * `detectCycle` instead.
 */
export function ancestorsOf(units: readonly UnitNode[], unitId: string): readonly string[] {
  const parentOf = new Map(units.map((unit) => [unit.id, unit.parentId]));
  const chain: string[] = [];
  const seen = new Set<string>([unitId]);

  let current = parentOf.get(unitId) ?? null;
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = parentOf.get(current) ?? null;
  }

  return chain;
}

/** Every unit at or below `unitId`, including itself. Used for org-scoped visibility. */
export function descendantsOf(units: readonly UnitNode[], unitId: string): readonly string[] {
  const childrenOf = new Map<string, string[]>();
  for (const unit of units) {
    if (unit.parentId === null) continue;
    const siblings = childrenOf.get(unit.parentId) ?? [];
    siblings.push(unit.id);
    childrenOf.set(unit.parentId, siblings);
  }

  const collected: string[] = [];
  const seen = new Set<string>();
  const queue = [unitId];

  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (seen.has(current)) continue;
    seen.add(current);
    collected.push(current);
    queue.push(...(childrenOf.get(current) ?? []));
  }

  return collected;
}

/**
 * Rejects a reparent that would create a cycle.
 *
 * A unit may not become its own parent, nor the child of any unit beneath it.
 * Without this a single drag in the org tree detaches a whole subtree from the
 * root: every query that walks upward loops, and every query that walks
 * downward silently stops returning those units.
 */
export function validateReparent(
  units: readonly UnitNode[],
  unitId: string,
  newParentId: string | null,
): Result<void> {
  if (newParentId === null) return ok(undefined);

  if (newParentId === unitId) {
    return err(ERROR_CODES.RULE_VIOLATION, 'A unit cannot be its own parent.', [
      { field: 'parentId', message: 'points at the unit being moved' },
    ]);
  }

  if (!units.some((unit) => unit.id === newParentId)) {
    return err(ERROR_CODES.NOT_FOUND, 'The chosen parent unit does not exist.');
  }

  if (descendantsOf(units, unitId).includes(newParentId)) {
    return err(
      ERROR_CODES.RULE_VIOLATION,
      'A unit cannot be moved beneath one of its own descendants — that would detach it from the tree.',
      [{ field: 'parentId', message: 'is inside the subtree being moved' }],
    );
  }

  return ok(undefined);
}

/** Finds an existing cycle, if the data already holds one. Returns the units involved. */
export function detectCycle(units: readonly UnitNode[]): readonly string[] | null {
  const parentOf = new Map(units.map((unit) => [unit.id, unit.parentId]));

  for (const unit of units) {
    const seen = new Set<string>([unit.id]);
    let current = parentOf.get(unit.id) ?? null;

    while (current !== null) {
      if (seen.has(current)) return [...seen];
      seen.add(current);
      current = parentOf.get(current) ?? null;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Tree assembly
// ---------------------------------------------------------------------------

export interface TreeNode<T extends UnitNode> {
  readonly unit: T;
  readonly depth: number;
  readonly children: readonly TreeNode<T>[];
}

/**
 * Assembles a forest from a flat list.
 *
 * Units whose parent is missing from the list — because it was filtered out, or
 * because the data is inconsistent — are surfaced as roots rather than dropped.
 * Silently losing a department from the org tree is worse than showing it in
 * the wrong place, because nobody notices the first.
 */
export function buildTree<T extends UnitNode>(
  units: readonly T[],
  sort: (a: T, b: T) => number = () => 0,
): readonly TreeNode<T>[] {
  const present = new Set(units.map((unit) => unit.id));
  const childrenOf = new Map<string | null, T[]>();

  for (const unit of units) {
    const key = unit.parentId !== null && present.has(unit.parentId) ? unit.parentId : null;
    const siblings = childrenOf.get(key) ?? [];
    siblings.push(unit);
    childrenOf.set(key, siblings);
  }

  const visited = new Set<string>();

  const build = (parentId: string | null, depth: number): readonly TreeNode<T>[] =>
    [...(childrenOf.get(parentId) ?? [])].sort(sort).flatMap((unit) => {
      // Guards against a pre-existing cycle so rendering cannot hang.
      if (visited.has(unit.id)) return [];
      visited.add(unit.id);
      return [{ unit, depth, children: build(unit.id, depth + 1) }];
    });

  return build(null, 0);
}

/** Flattens a tree back to a list in display order, keeping the depth. */
export function flattenTree<T extends UnitNode>(
  nodes: readonly TreeNode<T>[],
): readonly { unit: T; depth: number; hasChildren: boolean }[] {
  return nodes.flatMap((node) => [
    { unit: node.unit, depth: node.depth, hasChildren: node.children.length > 0 },
    ...flattenTree(node.children),
  ]);
}

// ---------------------------------------------------------------------------
// Deactivation
// ---------------------------------------------------------------------------

export interface DeactivationFacts {
  readonly activeChildCount: number;
  readonly activeAssignmentCount: number;
}

/**
 * Whether a unit may be deactivated.
 *
 * Both blocks exist to stop a unit disappearing out from under records that
 * still point at it. Deactivating a school with staff in it does not move those
 * staff anywhere — it just makes their department vanish from every screen that
 * filters on active units.
 */
export function validateDeactivation(unitName: string, facts: DeactivationFacts): Result<void> {
  const details: AppErrorDetail[] = [];

  if (facts.activeAssignmentCount > 0) {
    details.push({
      message: `${facts.activeAssignmentCount} ${
        facts.activeAssignmentCount === 1 ? 'person is' : 'people are'
      } currently assigned to it — transfer them first`,
    });
  }

  if (facts.activeChildCount > 0) {
    details.push({
      message: `it still has ${facts.activeChildCount} active ${
        facts.activeChildCount === 1 ? 'sub-unit' : 'sub-units'
      } — deactivate or move those first`,
    });
  }

  if (details.length > 0) {
    return err(ERROR_CODES.RULE_VIOLATION, `${unitName} cannot be deactivated yet.`, details);
  }

  return ok(undefined);
}

// ---------------------------------------------------------------------------
// Approving authority (Leave Policy §3.3)
// ---------------------------------------------------------------------------

export interface DesignationNode {
  readonly id: string;
  readonly approvingAuthorityDesignationId: string | null;
}

export const MAX_AUTHORITY_DEPTH = 10;

/**
 * Rejects an approving-authority mapping that loops.
 *
 * A cycle here means a leave request routes forever, or routes back to the
 * applicant. Both are found by HR months later, which is exactly the failure
 * CLAUDE.md guardrail 15 warns about.
 */
export function validateApprovingAuthority(
  designations: readonly DesignationNode[],
  designationId: string,
  authorityId: string | null,
): Result<void> {
  if (authorityId === null) return ok(undefined);

  if (authorityId === designationId) {
    return err(ERROR_CODES.RULE_VIOLATION, 'A designation cannot approve for itself.', [
      { field: 'approvingAuthorityDesignationId', message: 'points at the same designation', clause: 'Policy 3.3' },
    ]);
  }

  const authorityOf = new Map(
    designations.map((row) => [row.id, row.approvingAuthorityDesignationId] as const),
  );
  // Apply the proposed change before walking, so a chain that only loops once
  // the change lands is still caught.
  authorityOf.set(designationId, authorityId);

  const seen = new Set<string>([designationId]);
  let current: string | null = authorityId;

  while (current !== null) {
    if (seen.has(current)) {
      return err(
        ERROR_CODES.RULE_VIOLATION,
        'That mapping creates a loop in the approving-authority chain, so a leave request would never reach a decision.',
        [{ field: 'approvingAuthorityDesignationId', message: 'closes a cycle', clause: 'Policy 3.3' }],
      );
    }
    if (seen.size > MAX_AUTHORITY_DEPTH) {
      return err(
        ERROR_CODES.RULE_VIOLATION,
        `The approving-authority chain is longer than ${MAX_AUTHORITY_DEPTH} steps, which is almost certainly a mistake.`,
      );
    }
    seen.add(current);
    current = authorityOf.get(current) ?? null;
  }

  return ok(undefined);
}

/** The chain of approving authorities above a designation, nearest first. */
export function authorityChainOf(
  designations: readonly DesignationNode[],
  designationId: string,
): readonly string[] {
  const authorityOf = new Map(
    designations.map((row) => [row.id, row.approvingAuthorityDesignationId] as const),
  );
  const chain: string[] = [];
  const seen = new Set<string>([designationId]);

  let current = authorityOf.get(designationId) ?? null;
  while (current !== null && !seen.has(current) && chain.length < MAX_AUTHORITY_DEPTH) {
    seen.add(current);
    chain.push(current);
    current = authorityOf.get(current) ?? null;
  }

  return chain;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,29}$/;

/** Codes are user-facing and appear in reports and imports, so they are constrained. */
export function validateCode(code: string, field = 'code'): Result<string> {
  const normalised = code.trim().toUpperCase();
  if (!CODE_PATTERN.test(normalised)) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'That code is not valid.', [
      {
        field,
        message: 'use 2 to 30 characters: letters, digits, hyphen or underscore, starting with a letter or digit',
      },
    ]);
  }
  return ok(normalised);
}

export interface OrgUnitInput {
  readonly code: string;
  readonly name: string;
  readonly type: OrgUnitType;
}

export function validateOrgUnit(input: OrgUnitInput): Result<void> {
  const details: AppErrorDetail[] = [];

  const code = validateCode(input.code);
  if (!code.ok) return code as Result<void>;

  if (input.name.trim().length === 0) {
    details.push({ field: 'name', message: 'is required' });
  }

  if (details.length > 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'The unit details need correcting.', details);
  }
  return ok(undefined);
}

/**
 * A change to an effective-dated unit must postdate the period it supersedes.
 *
 * Backdating a rename over a period that has already been reported on would
 * rewrite history rather than record it.
 */
export function validateHistoryChange(
  currentEffectiveFrom: Date,
  newEffectiveFrom: Date,
): Result<void> {
  if (toCalendarDay(newEffectiveFrom).getTime() <= toCalendarDay(currentEffectiveFrom).getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The change must take effect after the current period began.', [
      {
        field: 'effectiveFrom',
        message: `the current period began ${toCalendarDay(currentEffectiveFrom).toISOString().slice(0, 10)}`,
      },
    ]);
  }
  return ok(undefined);
}

/** Latitude and longitude bounds, so a typo does not put a campus in the sea. */
export function validateCoordinates(latitude: number | null, longitude: number | null): Result<void> {
  const details: AppErrorDetail[] = [];
  if (latitude !== null && (latitude < -90 || latitude > 90)) {
    details.push({ field: 'latitude', message: 'must be between -90 and 90' });
  }
  if (longitude !== null && (longitude < -180 || longitude > 180)) {
    details.push({ field: 'longitude', message: 'must be between -180 and 180' });
  }
  if (details.length > 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'Those coordinates are not valid.', details);
  }
  return ok(undefined);
}
