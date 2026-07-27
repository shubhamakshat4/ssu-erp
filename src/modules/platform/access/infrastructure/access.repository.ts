import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function findUserByUsername(username: string, tx?: Tx) {
  return handle(tx).userAccount.findFirst({
    where: { username: username.trim().toLowerCase(), deletedAt: null },
  });
}

export async function findUserById(id: string, tx?: Tx) {
  return handle(tx).userAccount.findFirst({ where: { id, deletedAt: null } });
}

export async function findUserByPersonId(personId: string, tx?: Tx) {
  return handle(tx).userAccount.findFirst({ where: { personId, deletedAt: null } });
}

export async function listUsers(tx?: Tx) {
  return handle(tx).userAccount.findMany({ where: { deletedAt: null }, orderBy: { username: 'asc' } });
}

/**
 * A user's roles with their permission codes, in one query.
 *
 * Loaded on every request, so it is a single round trip rather than a role
 * lookup followed by a permission lookup per role.
 */
export async function loadGrantsFor(userAccountId: string, tx?: Tx) {
  return handle(tx).userRoleAssignment.findMany({
    where: { userAccountId, deletedAt: null },
    include: {
      role: {
        include: { permissions: { include: { permission: { select: { code: true } } } } },
      },
    },
  });
}

export async function recordLoginSuccess(id: string, tx?: Tx) {
  return handle(tx).userAccount.update({
    where: { id },
    data: { lastLoginAt: new Date(), failedLoginCount: 0 },
  });
}

export async function recordLoginFailure(id: string, lockAt: number, tx?: Tx) {
  const account = await handle(tx).userAccount.update({
    where: { id },
    data: { failedLoginCount: { increment: 1 } },
  });

  // Locking is a separate write so the count is always accurate even if the
  // threshold is later changed.
  if (account.failedLoginCount >= lockAt && account.status === 'ACTIVE') {
    return handle(tx).userAccount.update({ where: { id }, data: { status: 'LOCKED' } });
  }
  return account;
}

// ---------------------------------------------------------------------------
// Roles and permissions
// ---------------------------------------------------------------------------

export async function listRoles(tx?: Tx) {
  return handle(tx).role.findMany({
    where: { deletedAt: null },
    include: { permissions: { include: { permission: { select: { id: true, code: true } } } } },
    orderBy: { name: 'asc' },
  });
}

export async function findRoleByCode(code: string, tx?: Tx) {
  return handle(tx).role.findFirst({ where: { code, deletedAt: null } });
}

export async function listPermissions(tx?: Tx) {
  return handle(tx).permission.findMany({ where: { deletedAt: null }, orderBy: { code: 'asc' } });
}

export async function replaceRolePermissions(roleId: string, permissionIds: readonly string[], tx?: Tx) {
  const db = handle(tx);
  await db.rolePermission.deleteMany({ where: { roleId } });
  if (permissionIds.length === 0) return;
  await db.rolePermission.createMany({
    data: permissionIds.map((permissionId) => ({ roleId, permissionId })),
    skipDuplicates: true,
  });
}

export async function insertRoleAssignment(data: Prisma.UserRoleAssignmentUncheckedCreateInput, tx?: Tx) {
  return handle(tx).userRoleAssignment.create({ data });
}

export async function softDeleteRoleAssignment(id: string, updatedBy: string | null, tx?: Tx) {
  // Nothing is hard-deleted (CLAUDE.md guardrail 3). Revoking a role leaves the
  // record of it having been held.
  return handle(tx).userRoleAssignment.update({
    where: { id },
    data: { deletedAt: new Date(), updatedBy },
  });
}

export async function insertUserAccount(data: Prisma.UserAccountUncheckedCreateInput, tx?: Tx) {
  return handle(tx).userAccount.create({ data });
}

export async function updateUserAccount(id: string, data: Prisma.UserAccountUncheckedUpdateInput, tx?: Tx) {
  return handle(tx).userAccount.update({ where: { id }, data });
}

export async function countUserAccounts(tx?: Tx) {
  return handle(tx).userAccount.count({ where: { deletedAt: null } });
}

/**
 * People holding a role right now, by role code. One query.
 *
 * Exists because the approval router needs "who are the HR managers" on every
 * routing decision, and assembling it from the user-account list was a query
 * per account.
 */
export async function findPersonIdsWithRole(roleCode: string, asOf: Date, tx?: Tx): Promise<string[]> {
  const rows = await handle(tx).userRoleAssignment.findMany({
    where: {
      deletedAt: null,
      validFrom: { lte: asOf },
      OR: [{ validTo: null }, { validTo: { gte: asOf } }],
      role: { code: roleCode, status: 'ACTIVE', deletedAt: null },
      userAccount: { status: 'ACTIVE', deletedAt: null },
    },
    select: { userAccount: { select: { personId: true } } },
  });
  return [...new Set(rows.map((row) => row.userAccount.personId))];
}
