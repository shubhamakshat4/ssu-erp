/**
 * Seeder entry point.
 *
 * Configuration seeds — the rows the system cannot function without — run
 * first and are safe to re-run. Demo data arrives in Phase 13 and must be
 * seeded *through the service layer* so validation, audit entries and domain
 * events fire exactly as they will in real use.
 */
import { PrismaClient } from '@prisma/client';

import { seedAccessControl } from './access';
import { seedApprovalWorkflows } from './approval';
import { seedCalendars } from './calendar';
import { seedNotificationTemplates } from './notifications';
import { seedNumberingSchemes } from './numbering';
import { seedOrganisation } from './organisation';

const db = new PrismaClient();

async function main(): Promise<void> {
  console.log('Seeding configuration…');
  await seedNumberingSchemes(db);
  await seedOrganisation(db);
  await seedAccessControl(db);
  await seedCalendars(db);
  await seedNotificationTemplates(db);
  await seedApprovalWorkflows(db);

  console.log('');
  console.log('Demo data is implemented in Phase 13 (see docs/RELEASE-1-DEMO-DATA.md).');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
