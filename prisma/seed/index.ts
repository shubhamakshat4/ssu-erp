/**
 * Seeder entry point.
 *
 * Configuration seeds — the rows the system cannot function without — run
 * first and are safe to re-run. Demo data arrives in Phase 13 and must be
 * seeded *through the service layer* so validation, audit entries and domain
 * events fire exactly as they will in real use.
 */
import { wakeDatabase } from '../../scripts/wake-db';
import { db } from '../../src/lib/db';

import { seedAccessControl } from './access';
import { seedApprovalWorkflows } from './approval';
import { seedCalendars } from './calendar';
import { seedLeaveConfiguration } from './leave';
import { seedNotificationTemplates } from './notifications';
import { seedNumberingSchemes } from './numbering';
import { seedOrganisation } from './organisation';

/**
 * The application's client, not a second one.
 *
 * Two clients means two connection pools against one Neon endpoint, and the
 * seeder is exactly the kind of long batch that starves itself. It also means
 * `DB_CONNECTION=direct` reaches the seeder, which is what keeps it off the
 * transaction pooler.
 */
async function main(): Promise<void> {
  console.log('Seeding configuration…');
  await wakeDatabase();
  await seedNumberingSchemes(db);
  await seedOrganisation(db);
  await seedAccessControl(db);
  await seedCalendars(db);
  await seedNotificationTemplates(db);
  await seedApprovalWorkflows(db);
  await seedLeaveConfiguration(db);

  console.log('');
  console.log('Demo data is implemented in Phase 13 (see docs/RELEASE-1-DEMO-DATA.md).');
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
