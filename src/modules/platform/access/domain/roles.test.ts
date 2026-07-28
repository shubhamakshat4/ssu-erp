import { describe, expect, it } from 'vitest';

import { PERMISSIONS } from '@/modules/platform/access/domain/permissions';
import { ROLE_DEFINITIONS, type RoleCode } from '@/modules/platform/access/domain/roles';

const permissionsOf = (code: RoleCode): readonly string[] =>
  ROLE_DEFINITIONS.find((role) => role.code === code)?.permissions ?? [];

describe('role definitions', () => {
  it('lets a committee member act on approvals', () => {
    // A committee step puts one pending action in front of every member and
    // completes on a quorum. A member who cannot act is a vote that can never
    // be cast, which no quorum rule recovers from — the sabbatical simply
    // never completes, with nothing on any screen to say why.
    expect(permissionsOf('COMMITTEE_MEMBER')).toContain(PERMISSIONS.APPROVAL_ACT);
  });

  it('and read the leave it is being asked to decide', () => {
    expect(permissionsOf('COMMITTEE_MEMBER')).toContain(PERMISSIONS.LEAVE_READ_ALL);
  });

  it('gives every approving role what deciding requires', () => {
    for (const code of ['DEAN', 'HOD', 'VICE_CHANCELLOR', 'REGISTRAR'] as const) {
      expect(permissionsOf(code), code).toContain(PERMISSIONS.APPROVAL_ACT);
      expect(permissionsOf(code), code).toContain(PERMISSIONS.APPROVAL_READ);
    }
  });

  it('does not let an ordinary employee decide anybody’s leave', () => {
    expect(permissionsOf('EMPLOYEE')).not.toContain(PERMISSIONS.APPROVAL_ACT);
    expect(permissionsOf('EMPLOYEE')).not.toContain(PERMISSIONS.LEAVE_READ_ALL);
  });
});
