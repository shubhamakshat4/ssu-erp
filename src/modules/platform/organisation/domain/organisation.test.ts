import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/lib/result';
import {
  ancestorsOf,
  authorityChainOf,
  buildTree,
  descendantsOf,
  detectCycle,
  flattenTree,
  validateApprovingAuthority,
  validateCode,
  validateCoordinates,
  validateDeactivation,
  validateHistoryChange,
  validateOrgUnit,
  validateReparent,
  type DesignationNode,
  type UnitNode,
} from '@/modules/platform/organisation/domain/organisation';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * university
 *   └ campus
 *       ├ school-management
 *       │   ├ dept-finance
 *       │   └ dept-marketing
 *       └ school-arts
 */
const UNITS: UnitNode[] = [
  { id: 'university', parentId: null },
  { id: 'campus', parentId: 'university' },
  { id: 'school-management', parentId: 'campus' },
  { id: 'dept-finance', parentId: 'school-management' },
  { id: 'dept-marketing', parentId: 'school-management' },
  { id: 'school-arts', parentId: 'campus' },
];

describe('ancestorsOf', () => {
  it('walks to the root, nearest first', () => {
    expect(ancestorsOf(UNITS, 'dept-finance')).toEqual(['school-management', 'campus', 'university']);
  });

  it('returns nothing for a root', () => {
    expect(ancestorsOf(UNITS, 'university')).toEqual([]);
  });

  it('stops rather than looping if the data already holds a cycle', () => {
    const looped: UnitNode[] = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(ancestorsOf(looped, 'a')).toEqual(['b']);
  });
});

describe('descendantsOf', () => {
  it('includes the unit itself and everything beneath it, to arbitrary depth', () => {
    expect([...descendantsOf(UNITS, 'campus')].sort()).toEqual([
      'campus',
      'dept-finance',
      'dept-marketing',
      'school-arts',
      'school-management',
    ]);
  });

  it('returns just the unit for a leaf', () => {
    expect(descendantsOf(UNITS, 'dept-finance')).toEqual(['dept-finance']);
  });
});

describe('validateReparent — cycles must be rejected', () => {
  it('rejects a unit becoming its own parent', () => {
    const result = validateReparent(UNITS, 'campus', 'campus');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.RULE_VIOLATION);
  });

  it('rejects a unit moving beneath its own child', () => {
    const result = validateReparent(UNITS, 'campus', 'dept-finance');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toMatch(/descendant/i);
  });

  it('rejects a unit moving beneath a distant descendant', () => {
    expect(validateReparent(UNITS, 'university', 'dept-marketing').ok).toBe(false);
  });

  it('permits a move to a sibling subtree', () => {
    expect(validateReparent(UNITS, 'dept-finance', 'school-arts').ok).toBe(true);
  });

  it('permits promotion to the top level', () => {
    expect(validateReparent(UNITS, 'dept-finance', null).ok).toBe(true);
  });

  it('rejects a parent that does not exist', () => {
    const result = validateReparent(UNITS, 'dept-finance', 'nowhere');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.NOT_FOUND);
  });
});

describe('detectCycle', () => {
  it('finds nothing in a well-formed tree', () => {
    expect(detectCycle(UNITS)).toBeNull();
  });

  it('finds a two-unit cycle', () => {
    const looped: UnitNode[] = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(detectCycle(looped)).not.toBeNull();
  });

  it('finds a longer cycle', () => {
    const looped: UnitNode[] = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'c' },
      { id: 'c', parentId: 'a' },
    ];
    expect(detectCycle(looped)).not.toBeNull();
  });
});

describe('buildTree — arbitrary depth', () => {
  const named = UNITS.map((unit) => ({ ...unit, name: unit.id }));

  it('nests to arbitrary depth', () => {
    const tree = buildTree(named);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.unit.id).toBe('university');
    expect(tree[0]?.children[0]?.unit.id).toBe('campus');
    expect(flattenTree(tree).find((row) => row.unit.id === 'dept-finance')?.depth).toBe(3);
  });

  it('sorts siblings with the comparator given', () => {
    const tree = buildTree(named, (a, b) => a.name.localeCompare(b.name));
    const campus = tree[0]?.children[0];
    expect(campus?.children.map((child) => child.unit.id)).toEqual(['school-arts', 'school-management']);
  });

  it('surfaces an orphan as a root rather than dropping it', () => {
    // Losing a department silently is worse than showing it in the wrong place,
    // because nobody notices the first.
    const orphaned = [...named, { id: 'lost', parentId: 'deleted-unit', name: 'lost' }];
    const flat = flattenTree(buildTree(orphaned));
    expect(flat.some((row) => row.unit.id === 'lost')).toBe(true);
  });

  it('does not hang on a pre-existing cycle', () => {
    const looped = [
      { id: 'a', parentId: 'b', name: 'a' },
      { id: 'b', parentId: 'a', name: 'b' },
    ];
    expect(() => flattenTree(buildTree(looped))).not.toThrow();
  });

  it('reports which nodes have children', () => {
    const flat = flattenTree(buildTree(named));
    expect(flat.find((row) => row.unit.id === 'school-management')?.hasChildren).toBe(true);
    expect(flat.find((row) => row.unit.id === 'dept-finance')?.hasChildren).toBe(false);
  });
});

describe('validateDeactivation', () => {
  it('permits deactivating an empty leaf unit', () => {
    expect(validateDeactivation('Marketing', { activeChildCount: 0, activeAssignmentCount: 0 }).ok).toBe(true);
  });

  it('blocks a unit with staff still assigned, and says how many', () => {
    const result = validateDeactivation('Finance', { activeChildCount: 0, activeAssignmentCount: 7 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain('Finance');
      expect(result.error.details?.[0]?.message).toContain('7 people are currently assigned');
    }
  });

  it('blocks a unit with active sub-units', () => {
    const result = validateDeactivation('School of Management', {
      activeChildCount: 2,
      activeAssignmentCount: 0,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.details?.[0]?.message).toContain('2 active sub-units');
  });

  it('reports both blockers at once rather than one at a time', () => {
    const result = validateDeactivation('Campus', { activeChildCount: 3, activeAssignmentCount: 40 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.details).toHaveLength(2);
  });

  it('uses the singular for one person', () => {
    const result = validateDeactivation('Library', { activeChildCount: 0, activeAssignmentCount: 1 });
    if (!result.ok) expect(result.error.details?.[0]?.message).toContain('1 person is');
  });
});

describe('validateApprovingAuthority — Leave Policy 3.3', () => {
  const DESIGNATIONS: DesignationNode[] = [
    { id: 'president', approvingAuthorityDesignationId: null },
    { id: 'vc', approvingAuthorityDesignationId: 'president' },
    { id: 'dean', approvingAuthorityDesignationId: 'vc' },
    { id: 'professor', approvingAuthorityDesignationId: 'dean' },
  ];

  it('accepts a mapping up an existing chain', () => {
    expect(validateApprovingAuthority(DESIGNATIONS, 'professor', 'dean').ok).toBe(true);
  });

  it('accepts clearing the mapping, which falls back to the org unit head (ASM-13)', () => {
    expect(validateApprovingAuthority(DESIGNATIONS, 'professor', null).ok).toBe(true);
  });

  it('rejects a designation approving for itself', () => {
    const result = validateApprovingAuthority(DESIGNATIONS, 'dean', 'dean');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.details?.[0]?.clause).toBe('Policy 3.3');
  });

  it('rejects a mapping that closes a loop, which would leave a request undecided forever', () => {
    const result = validateApprovingAuthority(DESIGNATIONS, 'president', 'professor');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toMatch(/loop/i);
  });

  it('rejects a two-step loop', () => {
    const pair: DesignationNode[] = [
      { id: 'a', approvingAuthorityDesignationId: 'b' },
      { id: 'b', approvingAuthorityDesignationId: null },
    ];
    expect(validateApprovingAuthority(pair, 'b', 'a').ok).toBe(false);
  });
});

describe('authorityChainOf', () => {
  const DESIGNATIONS: DesignationNode[] = [
    { id: 'president', approvingAuthorityDesignationId: null },
    { id: 'vc', approvingAuthorityDesignationId: 'president' },
    { id: 'dean', approvingAuthorityDesignationId: 'vc' },
    { id: 'professor', approvingAuthorityDesignationId: 'dean' },
  ];

  it('walks from a professor to the top', () => {
    expect(authorityChainOf(DESIGNATIONS, 'professor')).toEqual(['dean', 'vc', 'president']);
  });

  it('returns nothing for an unmapped designation', () => {
    expect(authorityChainOf(DESIGNATIONS, 'president')).toEqual([]);
  });
});

describe('validateCode', () => {
  it('accepts and upper-cases a valid code', () => {
    const result = validateCode('dept-fin');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toBe('DEPT-FIN');
  });

  it('rejects a code with spaces or punctuation', () => {
    expect(validateCode('dept fin').ok).toBe(false);
    expect(validateCode('dept.fin').ok).toBe(false);
  });

  it('rejects a code that is too short or too long', () => {
    expect(validateCode('A').ok).toBe(false);
    expect(validateCode('A'.repeat(31)).ok).toBe(false);
  });
});

describe('validateOrgUnit', () => {
  it('requires a name', () => {
    expect(validateOrgUnit({ code: 'FIN', name: '   ', type: 'DEPARTMENT' }).ok).toBe(false);
  });

  it('accepts a well-formed unit', () => {
    expect(validateOrgUnit({ code: 'FIN', name: 'Finance', type: 'DEPARTMENT' }).ok).toBe(true);
  });
});

describe('validateHistoryChange', () => {
  it('rejects a change dated on or before the period it supersedes', () => {
    expect(validateHistoryChange(day('2026-01-01'), day('2026-01-01')).ok).toBe(false);
    expect(validateHistoryChange(day('2026-01-01'), day('2025-06-01')).ok).toBe(false);
  });

  it('accepts a change dated after', () => {
    expect(validateHistoryChange(day('2026-01-01'), day('2026-07-01')).ok).toBe(true);
  });
});

describe('validateCoordinates', () => {
  it('accepts coordinates in Odisha', () => {
    expect(validateCoordinates(20.4625, 85.8828).ok).toBe(true);
  });

  it('accepts absent coordinates', () => {
    expect(validateCoordinates(null, null).ok).toBe(true);
  });

  it('rejects a latitude outside the globe', () => {
    expect(validateCoordinates(120, 85).ok).toBe(false);
  });

  it('reports both when both are wrong', () => {
    const result = validateCoordinates(120, 200);
    if (!result.ok) expect(result.error.details).toHaveLength(2);
  });
});
