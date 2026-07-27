import { describe, expect, it } from 'vitest';

import { PERMISSIONS } from '@/modules/platform/access/domain/permissions';
import {
  describeScope,
  holdsPermission,
  isGrantActive,
  resolveScope,
  scopeAdmits,
  type RoleGrant,
} from '@/modules/platform/access/domain/scope';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const READ = PERMISSIONS.PERSON_READ;
const UNMASK = PERMISSIONS.PERSON_IDENTIFIER_UNMASK;

const grant = (overrides: Partial<RoleGrant> = {}): RoleGrant => ({
  roleId: 'role-employee',
  roleCode: 'EMPLOYEE',
  permissions: [READ],
  scopeType: 'SELF',
  scopeId: null,
  ...overrides,
});

/** management ⊃ finance, marketing. */
const DESCENDANTS: Record<string, string[]> = {
  management: ['management', 'finance', 'marketing'],
  arts: ['arts'],
  finance: ['finance'],
};
const expand = (id: string) => DESCENDANTS[id] ?? [id];

describe('holdsPermission', () => {
  it('is true when any grant carries it, whatever the scope', () => {
    expect(holdsPermission([grant({ scopeType: 'SELF' })], READ)).toBe(true);
  });

  it('is false for a permission no grant carries', () => {
    expect(holdsPermission([grant()], UNMASK)).toBe(false);
  });

  it('is false with no grants at all', () => {
    expect(holdsPermission([], READ)).toBe(false);
  });
});

describe('resolveScope', () => {
  it('returns none for a permission the actor does not hold', () => {
    expect(resolveScope([grant()], UNMASK, expand).kind).toBe('none');
  });

  it('a GLOBAL grant sees everything', () => {
    expect(resolveScope([grant({ scopeType: 'GLOBAL' })], READ, expand).kind).toBe('all');
  });

  it('an ORG_UNIT grant expands to the unit and its descendants', () => {
    const scope = resolveScope(
      [grant({ scopeType: 'ORG_UNIT', scopeId: 'management' })],
      READ,
      expand,
    );
    expect(scope.kind).toBe('orgUnits');
    if (scope.kind === 'orgUnits') {
      expect([...scope.unitIds].sort()).toEqual(['finance', 'management', 'marketing']);
    }
  });

  it('combines two org scopes by widening, not narrowing', () => {
    // Someone who is HOD of one department and Dean of another school sees the
    // union. Intersecting would show them almost nothing.
    const scope = resolveScope(
      [
        grant({ scopeType: 'ORG_UNIT', scopeId: 'management' }),
        grant({ scopeType: 'ORG_UNIT', scopeId: 'arts' }),
      ],
      READ,
      expand,
    );
    expect(scope.kind).toBe('orgUnits');
    if (scope.kind === 'orgUnits') expect(scope.unitIds).toHaveLength(4);
  });

  it('GLOBAL beats a narrower grant held alongside it', () => {
    const scope = resolveScope(
      [grant({ scopeType: 'ORG_UNIT', scopeId: 'finance' }), grant({ scopeType: 'GLOBAL' })],
      READ,
      expand,
    );
    expect(scope.kind).toBe('all');
  });

  it('falls back to self when only a SELF grant carries the permission', () => {
    expect(resolveScope([grant({ scopeType: 'SELF' })], READ, expand).kind).toBe('self');
  });

  it('ignores the scope of a grant that does not carry this permission', () => {
    // The wide grant is for a different permission; it must not widen this one.
    const scope = resolveScope(
      [
        grant({ scopeType: 'GLOBAL', permissions: [UNMASK] }),
        grant({ scopeType: 'SELF', permissions: [READ] }),
      ],
      READ,
      expand,
    );
    expect(scope.kind).toBe('self');
  });

  it('prefers an org scope over a legal entity scope when both are held', () => {
    const scope = resolveScope(
      [
        grant({ scopeType: 'LEGAL_ENTITY', scopeId: 'entity-1' }),
        grant({ scopeType: 'ORG_UNIT', scopeId: 'finance' }),
      ],
      READ,
      expand,
    );
    expect(scope.kind).toBe('orgUnits');
  });
});

describe('scopeAdmits', () => {
  it('none admits nothing, not even the actor themselves', () => {
    expect(scopeAdmits({ kind: 'none' }, { isSelf: true })).toBe(false);
  });

  it('all admits everything', () => {
    expect(scopeAdmits({ kind: 'all' }, { orgUnitId: 'anywhere' })).toBe(true);
  });

  it('self admits only the actor', () => {
    expect(scopeAdmits({ kind: 'self' }, { isSelf: true })).toBe(true);
    expect(scopeAdmits({ kind: 'self' }, { isSelf: false, orgUnitId: 'finance' })).toBe(false);
  });

  it('an org scope admits a record inside it and refuses one outside', () => {
    const scope = { kind: 'orgUnits', unitIds: ['finance', 'marketing'] } as const;
    expect(scopeAdmits(scope, { orgUnitId: 'finance' })).toBe(true);
    expect(scopeAdmits(scope, { orgUnitId: 'arts' })).toBe(false);
  });

  it('an org-scoped user still sees their own record from outside their scope', () => {
    const scope = { kind: 'orgUnits', unitIds: ['finance'] } as const;
    expect(scopeAdmits(scope, { orgUnitId: 'arts', isSelf: true })).toBe(true);
  });

  it('an org scope refuses a record with no org unit at all', () => {
    expect(scopeAdmits({ kind: 'orgUnits', unitIds: ['finance'] }, { orgUnitId: null })).toBe(false);
  });
});

describe('isGrantActive', () => {
  it('is active inside its window', () => {
    expect(isGrantActive({ validFrom: day('2026-01-01'), validTo: day('2026-12-31') }, day('2026-06-01'))).toBe(
      true,
    );
  });

  it('includes both endpoints', () => {
    const window = { validFrom: day('2026-01-01'), validTo: day('2026-12-31') };
    expect(isGrantActive(window, day('2026-01-01'))).toBe(true);
    expect(isGrantActive(window, day('2026-12-31'))).toBe(true);
  });

  it('is inactive before it starts and after it ends', () => {
    const window = { validFrom: day('2026-01-01'), validTo: day('2026-12-31') };
    expect(isGrantActive(window, day('2025-12-31'))).toBe(false);
    expect(isGrantActive(window, day('2027-01-01'))).toBe(false);
  });

  it('an open-ended grant never expires', () => {
    expect(isGrantActive({ validFrom: day('2020-01-01'), validTo: null }, day('2099-01-01'))).toBe(true);
  });
});

describe('describeScope', () => {
  it('reads as prose for the view-as screen', () => {
    expect(describeScope({ kind: 'all' })).toBe('the whole university');
    expect(describeScope({ kind: 'self' })).toBe('their own record only');
    expect(describeScope({ kind: 'none' })).toBe('nothing');
    expect(describeScope({ kind: 'orgUnits', unitIds: ['a'] })).toContain('1 org unit');
    expect(describeScope({ kind: 'orgUnits', unitIds: ['a', 'b'] })).toContain('2 org units');
  });
});
