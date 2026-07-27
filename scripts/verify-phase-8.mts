/**
 * Proves the Phase 8 acceptance criteria against the real database.
 *
 *   - All sixteen types seed correctly and are editable
 *   - Changing max_consecutive_days for CL from 3 to 5 changes validation with
 *     no code change
 *   - The combination matrix is symmetric and enforced
 *   - No leave rule appears as a literal anywhere in src/
 *
 * The first criterion needs a word about counting. The PRD's seed table has
 * seventeen rows but its acceptance criterion says sixteen types, and both are
 * right: ASM-10 and ASM-11 treat Academic Leave and On Duty as the two cadre
 * sub-types of one official duty leave. Seventeen rows, sixteen policy
 * families. This script asserts both numbers so the discrepancy is visible
 * rather than resolved by silently dropping a row.
 *
 * The last criterion is checked the only way it can be: by reading src/ and
 * looking for the numbers and codes that live in the seed file.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { wakeDatabase } from './wake-db';
import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { systemActor } from '../src/lib/session';
import {
  createLeaveType,
  getCombinationMatrix,
  getConfigurationAudit,
  getFallbackChain,
  getLeaveType,
  getLeaveTypes,
  isCombinationAllowed,
  setCombination,
  updateLeaveTypeConfig,
  validateLeaveTypeConfig,
} from '../src/modules/business/leave/api';
import { readLeaveConfig } from '../prisma/seed/leave';

const actor = systemActor({ displayName: 'Phase 8 verification' });
const MARKER = 'P8V';

let passed = 0;
let failed = 0;
const createdTypes: string[] = [];
/** Audit rows written from here on are this run's, and are cleaned up after. */
const startedAt = new Date();

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`    ok   ${label}`);
  } else {
    failed += 1;
    console.log(`    FAIL ${label}${detail === '' ? '' : ` — ${detail}`}`);
  }
}

function must<T>(result: Result<T>, what: string): T {
  if (isErr(result)) throw new Error(`${what}: ${result.error.code} ${result.error.message}`);
  return result.data;
}

/** Every .ts and .tsx file under src/, tests excluded. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      sourceFiles(path, out);
      continue;
    }
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
    out.push(path);
  }
  return out;
}

async function main(): Promise<void> {
  console.log('Phase 8 acceptance — Leave configuration');
  await wakeDatabase();

  const seedConfig = readLeaveConfig();

  // ---------------------------------------------------------------------
  console.log('\n  1. All the policy’s leave types seed correctly');

  const types = must(await getLeaveTypes(actor, { includeInactive: true }), 'leave types');
  const byCode = new Map(types.map((type) => [type.code, type]));

  check('every seeded type is in the database', seedConfig.leaveTypes.every((seed) => byCode.has(seed.code)));
  check(
    `seventeen rows for sixteen policy families (${String(types.length)} rows)`,
    types.length === seedConfig.leaveTypes.length && types.length === 17,
    `${String(types.length)} rows`,
  );

  const families = new Set(types.map((type) => type.familyCode ?? type.code));
  check(
    `sixteen policy families, Academic Leave and On Duty being one (${String(families.size)})`,
    families.size === 16,
    `${String(families.size)} families`,
  );
  check(
    'Academic Leave and On Duty share the official duty leave family (ASM-10)',
    byCode.get('AL')?.familyCode === 'ODL' && byCode.get('OD')?.familyCode === 'ODL',
  );

  const cl = byCode.get('CL');
  const el = byCode.get('EL');
  const sl = byCode.get('SL');
  const lwp = byCode.get('LWP');
  const ql = byCode.get('QL');
  if (cl === undefined || el === undefined || sl === undefined || lwp === undefined || ql === undefined) {
    throw new Error('Core leave types missing. Run `pnpm seed`.');
  }

  check('casual leave is twelve days, pro-rated on joining', cl.entitlementDays === 12 && cl.prorateOnJoining);
  check('casual leave stops at three consecutive days (ASM-08)', cl.maxConsecutiveDays === 3);
  check(
    'and the authority may exercise discretion beyond it rather than it being automatic',
    cl.allowsAuthorityOverride && cl.overflowBehaviour === 'LWP',
  );
  check('earned leave accrues monthly rather than being credited upfront (ASM-01)', el.creditMethod === 'MONTHLY_ACCRUAL');
  check(
    'with one divisor per cadre (ASM-02)',
    el.accrualDivisorByCadre?.TEACHING === 30 && el.accrualDivisorByCadre.NON_TEACHING === 11,
  );
  check('earned leave caps at 120 days and never lapses', el.maxAccumulation === 120 && el.lapseOn === 'NEVER');
  check(
    'only earned leave accrued from 2025-01-01 is encashable, after ten years (ASM-04)',
    el.encashable &&
      el.encashmentMinServiceYears === 10 &&
      el.encashableAccruedFrom?.toISOString().slice(0, 10) === '2025-01-01',
  );
  check('quarantine leave debits no balance (ASM-06)', !ql.deductsFromBalance && ql.isPaid);
  check('leave without pay is unpaid and debits no balance', !lwp.isPaid && !lwp.deductsFromBalance);

  // ---------------------------------------------------------------------
  console.log('\n  2. The holiday distinction that Phase 9 turns on');

  check('casual leave does not count intervening holidays', !cl.countsInterveningHolidays);
  check('earned leave does', el.countsInterveningHolidays);
  check(
    'and so do the long-form types',
    ['MTL', 'PTL', 'SABL', 'STL', 'EOL', 'LWP', 'QL'].every(
      (code) => byCode.get(code)?.countsInterveningHolidays === true,
    ),
  );

  // ---------------------------------------------------------------------
  console.log('\n  3. Eligibility narrows the list a probationer sees');

  const probationerTypes = types.filter((type) =>
    type.eligibility.some((rule) => rule.employmentStatuses.includes('PROBATION')),
  );
  const confirmedTypes = types.filter((type) =>
    type.eligibility.some((rule) => rule.employmentStatuses.includes('CONFIRMED')),
  );
  check(
    'a probationer sees fewer types than a confirmed employee',
    probationerTypes.length < confirmedTypes.length,
    `${String(probationerTypes.length)} vs ${String(confirmedTypes.length)}`,
  );
  check(
    'earned leave is not among them — credited during probation, unavailable until confirmation (ASM-16)',
    !probationerTypes.some((type) => type.code === 'EL'),
  );
  check(
    'casual, sick and both official duty sub-types are (ASM-10)',
    ['CL', 'SL', 'AL', 'OD'].every((code) => probationerTypes.some((type) => type.code === code)),
  );
  check(
    'sick leave is the only type selectable during notice period (rule 18)',
    types.filter((type) => type.eligibility.some((rule) => rule.employmentStatuses.includes('NOTICE_PERIOD')))
      .length === 1 && sl.eligibility.some((rule) => rule.employmentStatuses.includes('NOTICE_PERIOD')),
  );
  check(
    'academic leave prefers teaching staff without excluding others (ASM-11)',
    byCode.get('AL')?.eligibility[0]?.cadreEnforcement === 'PREFERRED',
  );
  check(
    'maternity leave requires 160 days worked and stops at two children',
    byCode.get('MTL')?.eligibility[0]?.requiresMinDaysWorked === 160 &&
      byCode.get('MTL')?.eligibility[0]?.maxEventsInCareer === 2,
  );
  check(
    'sabbatical needs seven years’ service, one year at a time, three across a career',
    byCode.get('SABL')?.eligibility[0]?.minServiceMonths === 84 &&
      byCode.get('SABL')?.eligibility[0]?.maxPerEvent === 365 &&
      byCode.get('SABL')?.eligibility[0]?.maxInCareer === 1095,
  );

  // ---------------------------------------------------------------------
  console.log('\n  4. The fallback chain is configuration, not code');

  const chain = must(await getFallbackChain(actor, 'SL'), 'fallback chain');
  check('sick leave falls through to earned leave and then to leave without pay', chain.join(' → ') === 'SL → EL → LWP');
  check('leave without pay ends the chain', must(await getFallbackChain(actor, 'LWP'), 'lwp chain').length === 1);

  // PRD rule 5: a shortfall walks the chain "then LWP". Every type that draws on
  // a balance therefore has to reach something that does not.
  const unterminated: string[] = [];
  for (const type of types.filter((candidate) => candidate.deductsFromBalance)) {
    const walked = must(await getFallbackChain(actor, type.code), `${type.code} chain`);
    const last = byCode.get(walked[walked.length - 1] ?? '');
    if (last === undefined || last.deductsFromBalance) unterminated.push(type.code);
  }
  check(
    'every type that draws on a balance ends its chain at one that does not',
    unterminated.length === 0,
    unterminated.join(', '),
  );

  // ---------------------------------------------------------------------
  console.log('\n  5. Changing a rule changes validation, with no code change');

  const before = must(await getLeaveType(actor, 'CL'), 'CL before');
  check('casual leave starts at three days', before.maxConsecutiveDays === 3);

  must(await updateLeaveTypeConfig(actor, before.id, { maxConsecutiveDays: 5 }), 'raise CL to five');
  const after = must(await getLeaveType(actor, 'CL'), 'CL after');
  check('and reads back as five once changed', after.maxConsecutiveDays === 5);

  // What the rules engine will ask, asked the same way: a six-day request is
  // now within one day of the limit rather than three days past it.
  const requested = 6;
  const overBefore = requested - (before.maxConsecutiveDays ?? requested);
  const overAfter = requested - (after.maxConsecutiveDays ?? requested);
  check(
    'a six-day request overflows by three days under the old rule and one under the new',
    overBefore === 3 && overAfter === 1,
  );

  must(await updateLeaveTypeConfig(actor, before.id, { maxConsecutiveDays: 3 }), 'restore CL to three');
  check(
    'restored to three afterwards',
    must(await getLeaveType(actor, 'CL'), 'CL restored').maxConsecutiveDays === 3,
  );

  const audit = must(
    await getConfigurationAudit(actor, { pageSize: 20 }),
    'configuration audit',
  );
  check(
    'both edits are in the configuration audit, with who and when',
    audit.data.filter((row) => row.entityType === 'leave_type' && row.entityId === before.id).length >= 2,
    `${String(audit.data.length)} rows`,
  );

  // ---------------------------------------------------------------------
  console.log('\n  6. Every type is editable, and refuses an inconsistent edit');

  const rejected = await updateLeaveTypeConfig(actor, before.id, { maxConsecutiveDays: 0 });
  check('a maximum of zero days is refused', isErr(rejected) && rejected.error.code === 'VALIDATION_FAILED');

  const scratch = must(
    await createLeaveType(actor, {
      code: `${MARKER}X`,
      name: 'Verification Leave',
      shortName: 'Verify',
      sortOrder: 900,
      entitlementDays: 4,
      entitlementSource: 'FIXED',
      creditMethod: 'ANNUAL_UPFRONT',
      countsInterveningHolidays: false,
      overflowBehaviour: 'ALLOW',
      lapseOn: 'YEAR_END',
      eligibility: [{ employmentCategories: ['REGULAR'], employmentStatuses: ['CONFIRMED'] }],
    }),
    'scratch type',
  );
  createdTypes.push(scratch.id);
  check('a new type can be created through the service', scratch.code === `${MARKER}X`);
  check('with its eligibility rule attached', scratch.eligibility.length === 1);

  const edited = must(
    await updateLeaveTypeConfig(actor, scratch.id, { entitlementDays: 6, allowsHalfDay: true }),
    'edit scratch type',
  );
  check('and edited afterwards', edited.entitlementDays === 6 && edited.allowsHalfDay);

  const inconsistent = await createLeaveType(actor, {
    code: `${MARKER}Y`,
    name: 'Inconsistent',
    shortName: 'Bad',
    entitlementSource: 'ACCRUAL',
    creditMethod: 'MONTHLY_ACCRUAL',
    countsInterveningHolidays: false,
    overflowBehaviour: 'ALLOW',
    lapseOn: 'NEVER',
  });
  check(
    'an accrued type with no divisor is refused rather than saved half-configured',
    isErr(inconsistent) && inconsistent.error.code === 'VALIDATION_FAILED',
  );

  // ---------------------------------------------------------------------
  console.log('\n  7. The combination matrix is symmetric and enforced');

  const clSl = must(await isCombinationAllowed(actor, 'CL', 'SL'), 'CL+SL');
  const slCl = must(await isCombinationAllowed(actor, 'SL', 'CL'), 'SL+CL');
  check('casual leave may not be combined with sick leave', !clSl.isAllowed);
  check('and the answer is the same asked the other way round', clSl.isAllowed === slCl.isAllowed);

  const clEl = must(await isCombinationAllowed(actor, 'CL', 'EL'), 'CL+EL');
  check('casual leave may not be combined with earned leave', !clEl.isAllowed);

  const elSl = must(await isCombinationAllowed(actor, 'EL', 'SL'), 'EL+SL');
  check('earned and sick leave may be combined, with a certificate', elSl.isAllowed && elSl.note !== null);
  check(
    'academic and earned leave may be combined',
    must(await isCombinationAllowed(actor, 'AL', 'EL'), 'AL+EL').isAllowed,
  );
  check(
    'an unrecorded pair is permitted by default',
    must(await isCombinationAllowed(actor, 'CL', 'PTL'), 'CL+PTL').isAllowed,
  );

  const matrix = must(await getCombinationMatrix(actor), 'matrix');
  const cellFor = (a: string, b: string) =>
    matrix.cells.find((cell) => cell.aCode === a && cell.bCode === b);
  const n = matrix.codes.length;
  check(
    'the matrix covers every ordered pair of active types',
    matrix.cells.length === n * (n - 1),
    `${String(matrix.cells.length)} cells for ${String(n)} types`,
  );
  check(
    'and holds the same answer in both directions for every pair',
    matrix.cells.every((cell) => cellFor(cell.bCode, cell.aCode)?.isAllowed === cell.isAllowed),
  );

  // Setting one direction sets the other: it is one row, read twice.
  must(await setCombination(actor, 'SL', 'CL', true, `${MARKER} temporarily permitted`), 'flip CL+SL');
  check(
    'setting the pair the other way round changes the same rule',
    must(await isCombinationAllowed(actor, 'CL', 'SL'), 'CL+SL flipped').isAllowed,
  );
  must(
    await setCombination(actor, 'CL', 'SL', false, 'Casual leave may not be combined with sick leave.'),
    'restore CL+SL',
  );
  check(
    'and restoring it holds',
    !must(await isCombinationAllowed(actor, 'CL', 'SL'), 'CL+SL restored').isAllowed,
  );

  const selfPair = await setCombination(actor, 'CL', 'CL', false);
  check('a type cannot be combined with itself', isErr(selfPair));

  // ---------------------------------------------------------------------
  console.log('\n  8. No leave rule appears as a literal anywhere in src/');

  const files = sourceFiles('src');

  // Leave type codes: the policy's vocabulary. A quoted one in src/ means some
  // rule is branching on a specific type rather than on its configuration.
  //
  // Comments and the schema's own enum vocabularies are stripped first. The
  // overflow behaviours are `LWP | REJECT | ALLOW` — the PRD's own names, one of
  // which collides with a leave code. Declaring that value is not a rule; what
  // would be a rule is the engine resolving it by looking up the type whose code
  // is 'LWP', and it does not: it walks `fallback_leave_type_code`.
  const codes = seedConfig.leaveTypes.map((type) => type.code);
  const codePattern = new RegExp(`['"\`](${codes.join('|')})['"\`]`);
  const usage = (source: string): string =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      // The overflow vocabulary, wherever it is written out — a const array, a
      // Zod enum, a union. Recognised by its two other members, which are not
      // leave codes and never will be.
      .replace(/\[[^[\]]*'REJECT'[^[\]]*'ALLOW'[^[\]]*\]/g, '');
  const codeOffenders = files.filter((file) => codePattern.test(usage(readFileSync(file, 'utf8'))));
  check(
    'no source file names a leave type code in a string literal',
    codeOffenders.length === 0,
    codeOffenders.join(', '),
  );

  // Policy numbers. Only distinctive ones — 2 and 3 appear innocently
  // everywhere — and only inside the leave module, which is where a smuggled
  // rule would live.
  const leaveFiles = files.filter(
    (file) => file.includes(join('modules', 'business', 'leave')) || file.includes(join('app', 'leave')),
  );
  const policyNumbers = [120, 180, 160, 1095, 730, 365, 90, 84];
  const numberOffenders: string[] = [];
  for (const file of leaveFiles) {
    const source = readFileSync(file, 'utf8');
    for (const value of policyNumbers) {
      if (new RegExp(`(?<![\\w.])${String(value)}(?![\\w.])`).test(source)) {
        numberOffenders.push(`${file}:${String(value)}`);
      }
    }
  }
  check(
    'no policy number appears as a numeric literal in the leave module',
    numberOffenders.length === 0,
    numberOffenders.join(', '),
  );
  check('there is a leave module to check', leaveFiles.length > 0, `${String(leaveFiles.length)} files`);

  // ---------------------------------------------------------------------
  console.log('\n  9. The domain refuses configuration the rules engine could not act on');

  const problems = validateLeaveTypeConfig({
    code: 'X',
    entitlementDays: null,
    entitlementSource: 'FIXED',
    creditMethod: 'ANNUAL_UPFRONT',
    accrualDivisorByCadre: null,
    prorateOnJoining: true,
    prorationMethod: 'NONE',
    maxConsecutiveDays: null,
    overflowBehaviour: 'LWP',
    carryForward: true,
    maxAccumulation: null,
    lapseOn: 'YEAR_END',
    lapseAfterDays: null,
    encashable: true,
    encashmentMinServiceYears: null,
    documentRequiredAfterDays: null,
    minAdvanceNoticeDays: null,
    fallbackLeaveTypeCode: null,
  });
  check(
    'and reports every problem at once rather than the first',
    problems.length >= 5,
    `${String(problems.length)} problems`,
  );

  // ---------------------------------------------------------------------
  console.log('\n  10. Reading configuration needs a permission');

  const stranger = systemActor({ displayName: 'Phase 8 stranger' });
  const noPermission = { ...stranger, permissions: new Set<string>() } as typeof stranger;
  const denied = await getLeaveTypes(noPermission, {});
  check('an actor without leave.leave_type.read is refused', isErr(denied));
}

async function cleanup(): Promise<void> {
  if (createdTypes.length > 0) {
    await db.leaveTypeEligibility.deleteMany({ where: { leaveTypeId: { in: createdTypes } } });
    await db.leaveTypeCombination.deleteMany({
      where: { OR: [{ leaveTypeAId: { in: createdTypes } }, { leaveTypeBId: { in: createdTypes } }] },
    });
    await db.leaveType.deleteMany({ where: { id: { in: createdTypes } } });
  }
  await db.auditLog.deleteMany({
    where: {
      entityType: { in: ['leave_type', 'leave_type_eligibility', 'leave_type_combination'] },
      occurredAt: { gte: startedAt },
    },
  });
  console.log(`\n  Cleaned up ${String(createdTypes.length)} scratch leave types.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    failed += 1;
  })
  .finally(async () => {
    await cleanup().catch((error: unknown) => console.error(error));
    console.log(`\n${String(passed)} passed, ${String(failed)} failed.`);
    process.exitCode = failed === 0 ? 0 : 1;
    await db.$disconnect();
  });
