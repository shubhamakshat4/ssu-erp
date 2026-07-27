import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput, humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  PERMISSIONS,
  ROLE_CODES,
  SCOPE_TYPES,
  describeScope,
  getEffectiveGrants,
  getPermissions,
  getRoles,
  getUserAccounts,
  resolveScope,
} from '@/modules/platform/access/api';
import { getOrganisationChoices } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../error-panel';
import { Disclosure, Section } from '../section';

import { assignRoleAction, revokeRoleAction, setRolePermissionsAction, setUserStatusAction } from './actions';

export const dynamic = 'force-dynamic';

export default async function AccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [roles, permissions, users, choices] = await Promise.all([
    getRoles(actor.data),
    getPermissions(actor.data),
    getUserAccounts(actor.data),
    getOrganisationChoices(actor.data),
  ]);
  if (isErr(roles)) return <ErrorPanel error={roles.error} />;
  if (isErr(permissions)) return <ErrorPanel error={permissions.error} />;
  if (isErr(users)) return <ErrorPanel error={users.error} />;
  if (isErr(choices)) return <ErrorPanel error={choices.error} />;

  const canManageRoles = actor.data.permissions.has(PERMISSIONS.ROLE_MANAGE);
  const canAssign = actor.data.permissions.has(PERMISSIONS.ROLE_ASSIGN);
  const today = new Date().toISOString().slice(0, 10);

  // "View as": the effective permissions of another user, without acting as them.
  const viewAsId = typeof params.viewAs === 'string' && params.viewAs !== '' ? params.viewAs : undefined;
  const viewAsUser = viewAsId === undefined ? undefined : users.data.find((row) => row.id === viewAsId);
  const viewAsGrants = viewAsId === undefined ? undefined : await getEffectiveGrants(actor.data, viewAsId);

  const modules = [...new Set(permissions.data.map((row) => row.module))].sort();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Access control</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Logic branches on permission codes, never on role names. A role is configuration; changing what it
          carries takes effect on the next request, not when a token expires.
        </p>
      </div>

      <Section
        title="Roles and permissions"
        description="The matrix HR edits. A ticked cell is one permission code held by one role."
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left">
                <th className="bg-background sticky left-0 px-2 py-2 font-medium">Permission</th>
                {roles.data.map((role) => (
                  <th key={role.id} className="px-2 py-2 text-center font-medium">
                    <span className="[writing-mode:vertical-rl] whitespace-nowrap">{role.name}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {modules.map((module) => (
                <>
                  <tr key={module} className="bg-muted/40">
                    <td className="px-2 py-1.5 font-medium" colSpan={roles.data.length + 1}>
                      {humanise(module)}
                    </td>
                  </tr>
                  {permissions.data
                    .filter((permission) => permission.module === module)
                    .map((permission) => (
                      <tr key={permission.id}>
                        <td className="bg-background sticky left-0 px-2 py-1.5 font-mono">{permission.code}</td>
                        {roles.data.map((role) => (
                          <td key={role.id} className="px-2 py-1.5 text-center">
                            {role.permissionCodes.includes(permission.code) ? (
                              <span className="text-green-700" aria-label="granted">
                                ●
                              </span>
                            ) : (
                              <span className="text-muted-foreground/30" aria-label="not granted">
                                ·
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                </>
              ))}
            </tbody>
          </table>
        </div>

        {canManageRoles && (
          <div className="mt-4">
            <Disclosure summary="Edit a role’s permissions">
              <ActionForm action={setRolePermissionsAction} submitLabel="Save permissions">
                <Field label="Role" htmlFor="roleId">
                  <select
                    id="roleId"
                    name="roleId"
                    required
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    {roles.data.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <fieldset className="border-border max-h-80 overflow-y-auto rounded-md border p-4">
                  <legend className="text-muted-foreground px-1 text-xs uppercase">Permissions</legend>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {permissions.data.map((permission) => (
                      <label key={permission.id} className="flex items-center gap-2 text-xs">
                        <input type="checkbox" name="permissionIds" value={permission.id} />
                        <span className="font-mono">{permission.code}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <p className="text-muted-foreground text-xs">
                  Saving replaces the role’s permissions with exactly what is ticked here.
                </p>
              </ActionForm>
            </Disclosure>
          </div>
        )}
      </Section>

      <Section
        title="User accounts"
        description="A role is held over a scope. The scope is what makes a HOD the head of their department rather than of the university."
      >
        {users.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            None yet. Phase 13’s demo data creates the demo logins.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 font-medium">Username</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Roles and scope</th>
                  <th className="px-3 py-2 font-medium">Last login</th>
                  <th className="px-3 py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {users.data.map((user) => (
                  <tr key={user.id}>
                    <td className="px-3 py-2 font-mono text-xs">{user.username}</td>
                    <td className="px-3 py-2">{humanise(user.status)}</td>
                    <td className="px-3 py-2">
                      {user.roles.length === 0 ? (
                        <span className="text-muted-foreground italic">none</span>
                      ) : (
                        <ul className="space-y-0.5">
                          {user.roles.map((role) => (
                            <li key={role.assignmentId} className="text-xs">
                              {role.roleName}{' '}
                              <span className="text-muted-foreground">
                                ({role.scopeType.toLowerCase().replace(/_/g, ' ')}
                                {role.scopeId === null
                                  ? ''
                                  : ` — ${choices.data.orgUnits.find((u) => u.id === role.scopeId)?.label.replace(/^—\s*/, '') ?? role.scopeId.slice(0, 8)}`}
                                )
                              </span>
                              {canAssign && (
                                <form action={revokeRoleAction} className="ml-2 inline">
                                  <input type="hidden" name="assignmentId" value={role.assignmentId} />
                                  <button
                                    type="submit"
                                    className="text-destructive text-xs underline-offset-2 hover:underline"
                                  >
                                    revoke
                                  </button>
                                </form>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="text-muted-foreground px-3 py-2 text-xs">
                      {user.lastLoginAt === null ? 'never' : user.lastLoginAt.toISOString().slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2">
                      <a href={`/access?viewAs=${user.id}`} className="text-xs underline-offset-2 hover:underline">
                        view as
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {canAssign && users.data.length > 0 && (
          <div className="mt-4 space-y-2">
            <Disclosure summary="Assign a role">
              <ActionForm action={assignRoleAction} submitLabel="Assign role">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="User" htmlFor="userAccountId">
                    <select
                      id="userAccountId"
                      name="userAccountId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {users.data.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.username}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Role" htmlFor="roleCode">
                    <EnumSelect id="roleCode" name="roleCode" options={ROLE_CODES} defaultValue="EMPLOYEE" />
                  </Field>
                  <Field label="Scope" htmlFor="scopeType" hint="ORG_UNIT includes every sub-unit">
                    <EnumSelect id="scopeType" name="scopeType" options={SCOPE_TYPES} defaultValue="SELF" />
                  </Field>
                  <Field label="Scoped to" htmlFor="scopeId" className="sm:col-span-2">
                    <select
                      id="scopeId"
                      name="scopeId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">(not scoped — for GLOBAL and SELF)</option>
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Valid from" htmlFor="validFrom">
                    <TextInput id="validFrom" name="validFrom" type="date" required defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>

            <Disclosure summary="Lock or unlock an account">
              <ActionForm action={setUserStatusAction} submitLabel="Apply">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="User" htmlFor="statusUser">
                    <select
                      id="statusUser"
                      name="userAccountId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {users.data.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.username} ({user.status.toLowerCase()})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Status" htmlFor="accountStatus">
                    <EnumSelect
                      id="accountStatus"
                      name="status"
                      options={['ACTIVE', 'SUSPENDED', 'LOCKED', 'DISABLED']}
                      defaultValue="ACTIVE"
                    />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>
          </div>
        )}
      </Section>

      {viewAsUser !== undefined && viewAsGrants !== undefined && !isErr(viewAsGrants) && (
        <Section
          title={`Effective permissions — ${viewAsUser.username}`}
          description="What this user can actually do, and how far it reaches. Inspection only; it does not act as them."
        >
          {viewAsGrants.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">This user holds no live roles, so they can see nothing.</p>
          ) : (
            <div className="space-y-4">
              <ul className="space-y-1 text-sm">
                {viewAsGrants.data.map((grant, index) => (
                  <li key={`${grant.roleCode}-${index}`}>
                    <span className="font-medium">{grant.roleCode}</span>{' '}
                    <span className="text-muted-foreground text-xs">
                      over {grant.scopeType.toLowerCase().replace(/_/g, ' ')}
                      {grant.scopeId === null
                        ? ''
                        : ` — ${choices.data.orgUnits.find((u) => u.id === grant.scopeId)?.label.replace(/^—\s*/, '') ?? grant.scopeId.slice(0, 8)}`}
                      , carrying {grant.permissions.length} permissions
                    </span>
                  </li>
                ))}
              </ul>

              <div className="border-border rounded-md border p-4 text-sm">
                <p className="font-medium">Reach, per permission</p>
                <ul className="text-muted-foreground mt-2 space-y-0.5 text-xs">
                  {[PERMISSIONS.PERSON_READ, PERMISSIONS.AFFILIATION_READ, PERMISSIONS.PERSON_IDENTIFIER_UNMASK].map(
                    (permission) => (
                      <li key={permission}>
                        <span className="font-mono">{permission}</span> →{' '}
                        {describeScope(
                          resolveScope(viewAsGrants.data, permission, (unitId) => [unitId]),
                        )}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            </div>
          )}
        </Section>
      )}
    </div>
  );
}
