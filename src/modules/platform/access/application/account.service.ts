import { hashPassword, verifyPassword } from '@/lib/password';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import { loadRoleGrants } from '@/modules/platform/access/application/authorisation.service';
import { requirePermission } from '@/modules/platform/access/application/authorise';
import type { Actor } from '@/modules/platform/access/domain/actor';
import { PERMISSIONS, type PermissionCode, type ScopeType } from '@/modules/platform/access/domain/permissions';
import type { RoleGrant } from '@/modules/platform/access/domain/scope';
import {
  findRoleByCode,
  findUserById,
  findUserByPersonId,
  findUserByUsername,
  insertRoleAssignment,
  findPersonIdsWithRole,
  loadGrantsFor,
  insertUserAccount,
  listPermissions,
  listRoles,
  listUsers,
  recordLoginFailure,
  recordLoginSuccess,
  replaceRolePermissions,
  softDeleteRoleAssignment,
  updateUserAccount,
} from '@/modules/platform/access/infrastructure/access.repository';
import { fieldsOnCreate, recordAudit } from '@/modules/platform/audit/api';

const ENTITY_USER = 'user_account';
const ENTITY_ROLE = 'role';
const ENTITY_ASSIGNMENT = 'user_role_assignment';

/** Consecutive failures before an account locks. Configuration, not a rule. */
const LOCK_AFTER_FAILURES = 8;

export interface AuthenticatedUser {
  readonly userAccountId: string;
  readonly personId: string;
  readonly username: string;
}

/**
 * Verifies a username and password.
 *
 * Every failure returns the *same* message. Distinguishing "no such user" from
 * "wrong password" hands an attacker a list of valid usernames, and a
 * university's usernames are guessable.
 *
 * A LOGIN audit row is written either way — a run of failures against one
 * account is exactly what the audit log exists to make visible.
 */
export async function authenticate(
  username: string,
  password: string,
  metadata: { ipAddress?: string | null; userAgent?: string | null } = {},
): Promise<Result<AuthenticatedUser>> {
  const deny = (): Result<AuthenticatedUser> =>
    err(ERROR_CODES.UNAUTHENTICATED, 'That username and password do not match.');

  const account = await findUserByUsername(username);
  if (account === null) {
    // Still spend the time hashing, so a missing account is not detectably
    // faster than a wrong password.
    await verifyPassword(password, null);
    return deny();
  }

  const systemActor: Actor = {
    userAccountId: account.id,
    affiliationId: null,
    personId: account.personId,
    displayName: account.username,
    permissions: new Set<PermissionCode>(),
    scopes: [],
    roleIds: [],
    ipAddress: metadata.ipAddress ?? null,
    userAgent: metadata.userAgent ?? null,
    requestId: null,
  };

  if (account.status !== 'ACTIVE') {
    await recordAudit(systemActor, [
      {
        entityType: ENTITY_USER,
        entityId: account.id,
        action: 'LOGIN',
        changedFields: { outcome: { old: null, new: `refused — account ${account.status.toLowerCase()}` } },
      },
    ]);
    return err(
      ERROR_CODES.UNAUTHENTICATED,
      account.status === 'LOCKED'
        ? 'This account is locked after too many failed attempts. Ask HR to unlock it.'
        : 'This account is not active.',
    );
  }

  if (!(await verifyPassword(password, account.passwordHash))) {
    await recordLoginFailure(account.id, LOCK_AFTER_FAILURES);
    await recordAudit(systemActor, [
      {
        entityType: ENTITY_USER,
        entityId: account.id,
        action: 'LOGIN',
        changedFields: { outcome: { old: null, new: 'failed' } },
      },
    ]);
    return deny();
  }

  await recordLoginSuccess(account.id);
  await recordAudit(systemActor, [
    {
      entityType: ENTITY_USER,
      entityId: account.id,
      action: 'LOGIN',
      changedFields: { outcome: { old: null, new: 'succeeded' } },
    },
  ]);

  return ok({ userAccountId: account.id, personId: account.personId, username: account.username });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface UserAccountView {
  readonly id: string;
  readonly personId: string;
  readonly username: string;
  readonly officialEmail: string | null;
  readonly status: 'ACTIVE' | 'SUSPENDED' | 'LOCKED' | 'DISABLED';
  readonly lastLoginAt: Date | null;
  readonly roles: readonly { assignmentId: string; roleCode: string; roleName: string; scopeType: ScopeType; scopeId: string | null }[];
}

export async function getUserAccounts(actor: Actor): Promise<Result<readonly UserAccountView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.USER_ACCOUNT_READ);
  if (isErr(allowed)) return allowed;

  const accounts = await listUsers();
  const roles = await listRoles();
  const roleById = new Map(roles.map((row) => [row.id, row]));

  const views: UserAccountView[] = [];
  for (const account of accounts) {
    const assignments = await loadGrantsFor(account.id);
    views.push({
      id: account.id,
      personId: account.personId,
      username: account.username,
      officialEmail: account.officialEmail,
      status: account.status,
      lastLoginAt: account.lastLoginAt,
      roles: assignments.map((assignment) => ({
        assignmentId: assignment.id,
        roleCode: roleById.get(assignment.roleId)?.code ?? 'UNKNOWN',
        roleName: roleById.get(assignment.roleId)?.name ?? 'Unknown role',
        scopeType: assignment.scopeType,
        scopeId: assignment.scopeId,
      })),
    });
  }
  return ok(views);
}

export interface RoleView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description: string | null;
  readonly isSystem: boolean;
  readonly permissionCodes: readonly string[];
}

export async function getRoles(actor: Actor): Promise<Result<readonly RoleView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ROLE_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listRoles();
  return ok(
    rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      isSystem: row.isSystem,
      permissionCodes: row.permissions.map((link) => link.permission.code),
    })),
  );
}

export async function getPermissions(actor: Actor) {
  const allowed = requirePermission(actor, PERMISSIONS.ROLE_READ);
  if (isErr(allowed)) return allowed;
  const rows = await listPermissions();
  return ok(
    rows.map((row) => ({
      id: row.id,
      code: row.code,
      module: row.module,
      resource: row.resource,
      action: row.action,
      description: row.description,
    })),
  );
}

/** The grants behind a user, for the "view as" screen. */
export async function getEffectiveGrants(
  actor: Actor,
  userAccountId: string,
): Promise<Result<readonly RoleGrant[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.VIEW_AS);
  if (isErr(allowed)) return allowed;
  return ok(await loadRoleGrants(userAccountId));
}

export async function getUserAccountForPerson(personId: string, tx?: Tx) {
  return findUserByPersonId(personId, tx);
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export interface CreateUserAccountInput {
  readonly personId: string;
  readonly username: string;
  readonly officialEmail?: string | null;
  readonly password: string;
}

export async function createUserAccount(
  actor: Actor,
  input: CreateUserAccountInput,
): Promise<Result<{ id: string; username: string }>> {
  const allowed = requirePermission(actor, PERMISSIONS.USER_ACCOUNT_MANAGE);
  if (isErr(allowed)) return allowed;

  const username = input.username.trim().toLowerCase();
  if (username.length < 3) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A username must be at least three characters.', [
      { field: 'username', message: 'too short' },
    ]);
  }
  if (input.password.length < 8) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A password must be at least eight characters.', [
      { field: 'password', message: 'too short' },
    ]);
  }

  // scrypt is deliberately slow; running it inside the transaction would hold a
  // connection open for the whole derivation.
  const passwordHash = await hashPassword(input.password);

  return withTransaction(async (tx) => {
    if ((await findUserByUsername(username, tx)) !== null) {
      return err(ERROR_CODES.ALREADY_EXISTS, `The username ${username} is already taken.`);
    }
    if ((await findUserByPersonId(input.personId, tx)) !== null) {
      return err(ERROR_CODES.ALREADY_EXISTS, 'That person already has a user account.');
    }

    const row = await insertUserAccount(
      {
        personId: input.personId,
        username,
        officialEmail: input.officialEmail ?? null,
        passwordHash,
        authProvider: 'CREDENTIALS',
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_USER,
          entityId: row.id,
          action: 'CREATE',
          // The hash never enters the audit log.
          changedFields: fieldsOnCreate(row, { sensitiveFields: ['passwordHash'] }),
        },
      ],
      tx,
    );

    return ok({ id: row.id, username: row.username });
  });
}

export async function setUserAccountStatus(
  actor: Actor,
  userAccountId: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'LOCKED' | 'DISABLED',
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.USER_ACCOUNT_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const before = await findUserById(userAccountId, tx);
    if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such user account.');

    // Unlocking clears the failure count, or the next wrong password relocks it.
    await updateUserAccount(
      userAccountId,
      { status, ...(status === 'ACTIVE' ? { failedLoginCount: 0 } : {}), updatedBy: actor.userAccountId },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_USER,
          entityId: userAccountId,
          action: 'UPDATE',
          changedFields: { status: { old: before.status, new: status } },
        },
      ],
      tx,
    );
    return ok(undefined);
  });
}

export async function setPassword(
  actor: Actor,
  userAccountId: string,
  password: string,
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.USER_ACCOUNT_MANAGE);
  if (isErr(allowed)) return allowed;

  if (password.length < 8) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A password must be at least eight characters.', [
      { field: 'password', message: 'too short' },
    ]);
  }

  const passwordHash = await hashPassword(password);

  return withTransaction(async (tx) => {
    await updateUserAccount(
      userAccountId,
      { passwordHash, failedLoginCount: 0, updatedBy: actor.userAccountId },
      tx,
    );
    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_USER,
          entityId: userAccountId,
          action: 'UPDATE',
          changedFields: { passwordHash: { old: '[redacted]', new: '[redacted]' } },
        },
      ],
      tx,
    );
    return ok(undefined);
  });
}

export interface AssignRoleInput {
  readonly userAccountId: string;
  readonly roleCode: string;
  readonly scopeType: ScopeType;
  readonly scopeId?: string | null;
  readonly validFrom: Date;
  readonly validTo?: Date | null;
}

export async function assignRole(actor: Actor, input: AssignRoleInput): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.ROLE_ASSIGN);
  if (isErr(allowed)) return allowed;

  const needsScope = input.scopeType === 'ORG_UNIT' || input.scopeType === 'LEGAL_ENTITY';
  if (needsScope && (input.scopeId == null || input.scopeId === '')) {
    return err(
      ERROR_CODES.VALIDATION_FAILED,
      'A scoped role must name the unit or entity it applies to.',
      [{ field: 'scopeId', message: `required for a ${input.scopeType.toLowerCase()} scope` }],
    );
  }

  return withTransaction(async (tx) => {
    const role = await findRoleByCode(input.roleCode, tx);
    if (role === null) return err(ERROR_CODES.NOT_FOUND, `No role with code ${input.roleCode}.`);

    const account = await findUserById(input.userAccountId, tx);
    if (account === null) return err(ERROR_CODES.NOT_FOUND, 'No such user account.');

    const row = await insertRoleAssignment(
      {
        userAccountId: input.userAccountId,
        roleId: role.id,
        scopeType: input.scopeType,
        scopeId: needsScope ? (input.scopeId ?? null) : null,
        validFrom: input.validFrom,
        validTo: input.validTo ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_ASSIGNMENT,
          entityId: row.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(row),
        },
      ],
      tx,
    );

    return ok(row.id);
  });
}

export async function revokeRole(actor: Actor, assignmentId: string): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.ROLE_ASSIGN);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    await softDeleteRoleAssignment(assignmentId, actor.userAccountId, tx);
    await recordAudit(
      actor,
      [{ entityType: ENTITY_ASSIGNMENT, entityId: assignmentId, action: 'DELETE', changedFields: null }],
      tx,
    );
    return ok(undefined);
  });
}

export async function setRolePermissions(
  actor: Actor,
  roleId: string,
  permissionIds: readonly string[],
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.ROLE_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    await replaceRolePermissions(roleId, permissionIds, tx);
    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_ROLE,
          entityId: roleId,
          action: 'UPDATE',
          changedFields: { permissions: { old: null, new: `${permissionIds.length} permissions` } },
        },
      ],
      tx,
    );
    return ok(undefined);
  });
}

/**
 * People holding a role right now.
 *
 * Deliberately unpermissioned and narrow: the approval router calls it on every
 * routing decision to find the HR managers a stranded request falls back to,
 * and gating it would make routing depend on the applicant's permissions.
 */
export async function getPersonIdsWithRole(roleCode: string, asOf: Date = new Date()): Promise<readonly string[]> {
  return findPersonIdsWithRole(roleCode, asOf);
}
