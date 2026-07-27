/**
 * Access control configuration.
 *
 * Permissions and roles are configuration the system cannot run without, so
 * they are seeded here rather than with the demo data. The *demo accounts* in
 * RELEASE-1-DEMO-DATA.md §3 need people to attach to, so they are created in
 * Phase 13 alongside the people.
 *
 * Idempotent. Re-running refreshes the permission list and re-applies the
 * default role matrix — which means a role edited by HR is reset. That is the
 * right trade for a proof of concept, where the seed is the source of truth;
 * a production seeder would leave edited roles alone.
 */
import type { PrismaClient } from '@prisma/client';

import { ALL_PERMISSIONS, ROLE_DEFINITIONS } from '../../src/modules/platform/access/api';

export async function seedAccessControl(db: PrismaClient): Promise<void> {
  for (const code of ALL_PERMISSIONS) {
    const [module, resource, action] = code.split('.') as [string, string, string];
    await db.permission.upsert({
      where: { code },
      update: { module, resource, action },
      create: { code, module, resource, action },
    });
  }
  console.log(`  ${ALL_PERMISSIONS.length} permissions`);

  const permissionIds = new Map(
    (await db.permission.findMany({ select: { id: true, code: true } })).map((row) => [row.code, row.id]),
  );

  for (const definition of ROLE_DEFINITIONS) {
    const role = await db.role.upsert({
      where: { code: definition.code },
      update: { name: definition.name, description: definition.description, isSystem: true },
      create: {
        code: definition.code,
        name: definition.name,
        description: definition.description,
        isSystem: true,
        status: 'ACTIVE',
      },
    });

    // Replace rather than merge, so a permission removed from the definition is
    // actually removed rather than lingering from an earlier run.
    await db.rolePermission.deleteMany({ where: { roleId: role.id } });
    await db.rolePermission.createMany({
      data: [...new Set(definition.permissions)]
        .map((code) => permissionIds.get(code))
        .filter((id): id is string => id !== undefined)
        .map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });
  }

  console.log(`  ${ROLE_DEFINITIONS.length} roles with their default permission matrix`);
}
