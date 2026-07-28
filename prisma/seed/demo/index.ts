/**
 * The demo data (PRD Phase 13).
 *
 * Order is the whole design here. Structure before people, because a person
 * needs a department. People before jobs, because the annual credit job credits
 * whoever it finds. Jobs before scenarios, because "sick leave at exactly 30"
 * is an adjustment *on top of* what the job credited — seeding the number
 * directly would hide the arithmetic the demo exists to show.
 *
 * Idempotent by the only check that means anything: if the demo logins are
 * already there, the demo data is already there. Re-running is a no-op rather
 * than a second university.
 */
import type { PrismaClient } from '@prisma/client';

import { isErr } from '../../../src/lib/result';
import { reconcileBalances } from '../../../src/modules/business/leave/api';
import { getUserAccounts, type Actor } from '../../../src/modules/platform/access/api';
import { getDesignations } from '../../../src/modules/platform/organisation/api';

import { seedOpeningBalances } from './balances';
import { unwrap } from './helpers';
import { seedLeaveHistory } from './history';
import { createDemoLogin, seedLeadership, DEMO_PASSWORD, type DemoLogin } from './leadership';
import { seedPeople, type DemoPerson } from './people';
import { calendarDay, createRandom, DEMO_SEED } from './random';
import { arrangeScenarios, hireScenarioCast, type ScenarioRecord } from './scenarios';
import { seedStructure } from './structure';
import { seedDocuments, seedNotifications } from './supporting';

/** Volumes. Reduced from the spec's figures only where the spec's own runtime target forces it. */
const POPULATION = { teaching: 95, nonTeaching: 65, contract: 12, guest: 8 };
const HISTORICAL_APPLICATIONS = 1000;
const PENDING_APPLICATIONS = 30;
const DOCUMENTS = 45;
const NOTIFICATIONS = 70;

export interface DemoSeedResult {
  readonly skipped: boolean;
  readonly people: number;
  readonly logins: readonly DemoLogin[];
  readonly scenarios: readonly ScenarioRecord[];
  readonly historical: number;
  readonly pending: number;
  readonly documents: number;
  readonly notifications: number;
  readonly discrepancies: number;
  readonly seconds: number;
}

export async function seedDemoData(db: PrismaClient, actor: Actor): Promise<DemoSeedResult> {
  const startedAt = Date.now();
  const empty: DemoSeedResult = {
    skipped: true,
    people: 0,
    logins: [],
    scenarios: [],
    historical: 0,
    pending: 0,
    documents: 0,
    notifications: 0,
    discrepancies: 0,
    seconds: 0,
  };

  // The marker is one of the last logins created, not one of the first, so a
  // run that died halfway is not mistaken for a run that finished.
  const accounts = unwrap(await getUserAccounts(actor), 'user accounts');
  if (accounts.some((account) => account.username === 'consultant@demo.ssu')) {
    console.log('  demo data is already present — skipping (run `pnpm seed:reset` to rebuild it)');
    return empty;
  }
  if (accounts.some((account) => account.username === 'hrhead@demo.ssu')) {
    throw new Error(
      'A previous seed stopped partway: the office holders are here but the demo is incomplete. ' +
        'Run `pnpm seed:reset` to rebuild from clean — re-running over a half-seeded database would duplicate people.',
    );
  }

  const random = createRandom(DEMO_SEED);
  const today = calendarDay(new Date());
  const year = today.getUTCFullYear();
  const usedNames = new Set<string>();
  const usedEmails = new Set<string>();

  // 1 — the campus, its faculties and its departments (ASM-22: placeholder).
  const structure = await seedStructure(actor, new Date(Date.UTC(year - 20, 0, 1)));
  console.log(
    `  structure: ${String(structure.faculties.size)} faculties, ${String(structure.teachingDepartments.size)} teaching and ${String(structure.adminDepartments.size)} administrative departments`,
  );

  const designations = unwrap(await getDesignations(actor, true), 'designations');

  // 2 — the office holders, so routing has somebody to route to.
  const leadership = await seedLeadership(actor, structure, designations, random, today, usedNames, usedEmails);
  console.log(`  ${String(leadership.people.length)} office holders, every unit with a head`);

  // 3 — the population.
  const population = await seedPeople(actor, structure, designations, random, today, POPULATION, usedNames, usedEmails);
  console.log(`  ${String(population.length)} staff across teaching, administration, contract and guest engagements`);

  // 4 — the scenario cast, hired before the jobs run so the jobs credit them.
  const cast = await hireScenarioCast(actor, structure, designations, random, today, usedNames, usedEmails);
  const castPeople = Object.values(cast);
  console.log(`  ${String(castPeople.length)} named people for the thirty-six scenarios`);

  const everybody: DemoPerson[] = [...leadership.people, ...population, ...castPeople];

  // 5 — this year's credits and accruals, computed by the jobs' own arithmetic
  // and written in batches. See `balances.ts` for why, and what it costs.
  const opening = await seedOpeningBalances(db, actor, everybody, today);
  console.log(
    `  opening position: ${String(opening.credited)} annual credits, ${String(opening.accrued)} monthly accruals, ${String(opening.withheld)} withheld at a cap`,
  );

  // 6 — the scenarios, arranged on top of those balances.
  const scenarios = await arrangeScenarios(actor, cast, structure, leadership, random, today);
  console.log(`  ${String(scenarios.records.length)} scenarios arranged`);

  // 7 — the four self-service logins, drawn from the scenario cast.
  const logins: DemoLogin[] = [...leadership.logins];
  logins.push(
    await createDemoLogin(actor, scenarios.professor, 'prof.confirmed@demo.ssu', 'EMPLOYEE', 'Standard employee self-service', 'Professor'),
    await createDemoLogin(actor, scenarios.probationer, 'staff.probation@demo.ssu', 'EMPLOYEE', 'Restricted leave eligibility on probation', 'Assistant Professor'),
    await createDemoLogin(actor, scenarios.guest, 'guest.faculty@demo.ssu', 'EMPLOYEE', 'Category-restricted leave types', 'Guest faculty'),
    await createDemoLogin(actor, scenarios.consultant, 'consultant@demo.ssu', 'EMPLOYEE', 'Special casual leave only', 'Consultant'),
  );

  // 8 — eighteen months behind, and a queue in front.
  const history = await seedLeaveHistory(
    db,
    actor,
    everybody,
    random,
    today,
    { historical: HISTORICAL_APPLICATIONS, pending: PENDING_APPLICATIONS },
    new Set(castPeople.map((person) => person.affiliationId)),
  );
  console.log(`  ${String(history.historical)} historical applications, ${String(history.pending)} waiting for approval`);

  // 9 — the shelves the screens display.
  const documents = await seedDocuments(actor, everybody, random, today, DOCUMENTS);
  const notifications = await seedNotifications(everybody, random, NOTIFICATIONS);
  console.log(`  ${String(documents)} documents, ${String(notifications)} notifications`);

  // 10 — the check that matters: every balance is the sum of its ledger.
  const reconciled = await reconcileBalances(actor, year);
  const discrepancies = isErr(reconciled) ? -1 : reconciled.data.discrepancies.length;

  return {
    skipped: false,
    people: everybody.length,
    logins,
    scenarios: scenarios.records,
    historical: history.historical,
    pending: history.pending,
    documents,
    notifications,
    discrepancies,
    seconds: Math.round((Date.now() - startedAt) / 1000),
  };
}

/**
 * The demo script, printed at the end of a run.
 *
 * Whoever runs the demo needs the generated names — a scenario table that says
 * "the employee who joined on 16 February" is useless when the audience is
 * watching and the search box wants a name (spec §8).
 */
export function reportDemoData(result: DemoSeedResult): void {
  if (result.skipped) return;

  console.log('');
  console.log(`Demo data seeded in ${String(result.seconds)}s.`);
  console.log(
    `  ${String(result.people)} people · ${String(result.historical)} historical applications · ${String(result.pending)} pending · ${String(result.documents)} documents · ${String(result.notifications)} notifications`,
  );
  console.log(
    result.discrepancies === 0
      ? '  every balance reconciles against its ledger — 0 discrepancies'
      : `  WARNING: ${String(result.discrepancies)} balances disagree with the ledger`,
  );

  console.log('');
  console.log(`Demo logins — password for all of them: ${DEMO_PASSWORD}`);
  const width = Math.max(...result.logins.map((login) => login.username.length));
  for (const login of result.logins) {
    console.log(`  ${login.username.padEnd(width)}  ${login.personName} — ${login.designation}`);
    console.log(`  ${' '.repeat(width)}  ${login.demonstrates}`);
  }

  console.log('');
  console.log('Scenario cohort — the person to search for, and what they show');
  for (const scenario of result.scenarios) {
    console.log(`  ${String(scenario.number).padStart(2)}. ${scenario.title}`);
    console.log(`      ${scenario.person} — ${scenario.shows}`);
  }

  console.log('');
  console.log('The faculty and department names are placeholders (ASM-22). Replace them with the');
  console.log('university’s real structure before demonstrating to leadership.');
}
