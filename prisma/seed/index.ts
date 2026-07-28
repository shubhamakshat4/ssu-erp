/**
 * Seeder entry point.
 *
 * Configuration seeds — the rows the system cannot function without — run
 * first and are safe to re-run. The demo data follows, seeded through the
 * service layer so validation, audit entries and domain events fire exactly as
 * they will in real use, and skipped entirely if it is already there.
 *
 * The demo data needs the event subscriptions registered: approving a seeded
 * leave application is a decision in platform/approval that business/leave only
 * hears about through the bus. Without `bootstrapSubscriptions` the seeded
 * approvals would leave every application pending and no ledger row anywhere.
 */
import { wakeDatabase } from '../../scripts/wake-db';
import { bootstrapSubscriptions } from '../../src/lib/bootstrap';
import { db } from '../../src/lib/db';
import { systemActor } from '../../src/lib/session';

import { seedAccessControl } from './access';
import { seedApprovalWorkflows } from './approval';
import { seedCalendars } from './calendar';
import { reportDemoData, seedDemoData } from './demo';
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
  bootstrapSubscriptions();

  await seedNumberingSchemes(db);
  await seedOrganisation(db);
  await seedAccessControl(db);
  await seedCalendars(db);
  await seedNotificationTemplates(db);
  await seedApprovalWorkflows(db);
  await seedLeaveConfiguration(db);

  console.log('');
  console.log('Seeding demo data…');
  const actor = systemActor({ displayName: 'Demo data seeder' });
  const result = await seedDemoData(db, actor);
  reportDemoData(result);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
