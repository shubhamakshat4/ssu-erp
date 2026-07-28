/**
 * Proves the Phase 9 acceptance criteria against the real database.
 *
 *   - Every rule has at least one passing test citing its policy clause
 *   - Two employees taking identical dates as CL and as EL produce different
 *     day counts when a holiday falls inside
 *   - The overflow plan is correct for a three-way SL → EL → LWP split
 *   - No rule reads a hardcoded number
 *
 * The unit tests in src/modules/business/leave/domain cover the rules against
 * fixtures — 146 of them, each citing its clause. This script does the thing
 * they cannot: it runs the same functions against the *seeded policy* and the
 * *real calendar*, so a rule that works on a made-up leave type and fails on
 * casual leave is caught here.
 *
 * That distinction matters most for the first acceptance criterion. A test
 * asserting that a type with `counts_intervening_holidays = false` skips
 * holidays proves the function. Only reading CL and EL out of the database and
 * running a real week through the real 2026 calendar proves the system.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { db } from '../src/lib/db';
import { isErr, type Result } from '../src/lib/result';
import { systemActor } from '../src/lib/session';
import {
  applyCap,
  applyConsecutiveLimit,
  calculateAccrual,
  calculateEncashment,
  calculateLeaveDays,
  calculateProration,
  calculateYearEnd,
  checkVacationQuota,
  describeOverflowPlan,
  evaluateEligibility,
  getEligibleLeaveTypes,
  getFallbackChain,
  getLeaveTypes,
  hasLapsed,
  resolveOverflow,
  toOverflowChain,
  validateApplication,
  type ClassifiedDay,
  type EligibilitySubject,
  type LeaveTypeConfig,
} from '../src/modules/business/leave/api';
import { describeRange, getCalendars, getHolidays, getWorkingPattern } from '../src/modules/platform/calendar/api';

import { wakeDatabase } from './wake-db';

const actor = systemActor({ displayName: 'Phase 9 verification' });
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let passed = 0;
let failed = 0;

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

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      sourceFiles(path, out);
      continue;
    }
    if (!/\.tsx?$/.test(entry) || /\.(test|fixture)\.tsx?$/.test(entry)) continue;
    out.push(path);
  }
  return out;
}

function subject(overrides: Partial<EligibilitySubject> = {}): EligibilitySubject {
  return {
    cadre: 'TEACHING',
    employmentCategory: 'REGULAR',
    employmentStatus: 'CONFIRMED',
    gender: 'FEMALE',
    dateOfJoining: day('2014-01-01'),
    daysWorkedInLastYear: 250,
    ...overrides,
  };
}

async function main(): Promise<void> {
  console.log('Phase 9 acceptance — Leave rules engine');
  await wakeDatabase();

  const types = must(await getLeaveTypes(actor, { includeInactive: false }), 'leave types');
  const byCode = new Map(types.map((type) => [type.code, type]));
  const need = (code: string): LeaveTypeConfig => {
    const type = byCode.get(code);
    if (type === undefined) throw new Error(`${code} is not seeded. Run \`pnpm seed\`.`);
    return type;
  };

  const cl = need('CL');
  const el = need('EL');
  const sl = need('SL');
  const sv = need('SV');
  const coff = need('COFF');

  // ---------------------------------------------------------------------
  console.log('\n  1. The acceptance criterion: identical dates, different counts');

  const calendars = must(await getCalendars(actor, 2026), 'calendars');
  const calendar = calendars.find((row) => row.isDefault) ?? calendars[0];
  if (calendar === undefined) throw new Error('No 2026 calendar. Run `pnpm seed` first.');

  const pattern = must(await getWorkingPattern(actor, calendar.id), 'working pattern');
  const holidays = must(await getHolidays(actor, calendar.id), 'holidays');

  // A real week from the seeded 2026 calendar, chosen because a holiday falls
  // inside it. Nothing about the dates is special to either leave type.
  const holiday = holidays.find((entry) => {
    const date = new Date(entry.date);
    const weekday = date.getUTCDay();
    return weekday >= 1 && weekday <= 5 && date.getUTCFullYear() === 2026;
  });
  if (holiday === undefined) throw new Error('The 2026 calendar has no midweek holiday to test with.');

  const holidayDate = new Date(holiday.date);
  const from = new Date(holidayDate.getTime() - 2 * 86_400_000);
  const to = new Date(holidayDate.getTime() + 2 * 86_400_000);

  const breakdown = describeRange(from, to, pattern, holidays);
  const days: ClassifiedDay[] = breakdown.days.map((classification) => ({
    date: classification.date,
    kind: classification.kind,
    holidayName: classification.holidayName,
  }));

  const asCasual = calculateLeaveDays(cl, days);
  const asEarned = calculateLeaveDays(el, days);

  check(
    `the range covers ${holiday.name} on ${holidayDate.toISOString().slice(0, 10)}`,
    asCasual.excludedHolidays.length > 0,
    JSON.stringify(asCasual.excludedHolidays),
  );
  check(
    `casual leave is charged ${String(asCasual.chargeableDays)} days and earned leave ${String(asEarned.chargeableDays)}`,
    asEarned.chargeableDays > asCasual.chargeableDays,
    `${String(asCasual.chargeableDays)} vs ${String(asEarned.chargeableDays)}`,
  );
  check(
    'earned leave is charged every calendar day in the range',
    asEarned.chargeableDays === breakdown.calendarDays,
  );
  check(
    'and the difference is exactly the holidays and weekly offs casual leave skipped',
    asEarned.chargeableDays - asCasual.chargeableDays ===
      asCasual.excludedHolidays.length + asCasual.excludedWeeklyOffs,
  );

  // ---------------------------------------------------------------------
  console.log('\n  2. The acceptance criterion: a three-way SL → EL → LWP split');

  const chain = must(await getFallbackChain(actor, 'SL'), 'sick leave chain');
  check('the chain is read from configuration, not written into the engine', chain.join('→') === 'SL→EL→LWP');

  // Built through the domain helper rather than by hand. Doing it by hand is
  // how the last day of the request goes missing: leave without pay has no
  // balance to look up, and the obvious `balances.get(code) ?? 0` turns its
  // unlimited link into an empty one.
  const balances = new Map([
    ['SL', 4],
    ['EL', 2],
  ]);
  const steps = toOverflowChain(
    chain.map((code) => ({ code, deductsFromBalance: need(code).deductsFromBalance })),
    balances,
  );
  const plan = resolveOverflow(7, steps);
  check(
    'seven days with four sick and two earned left splits four, two, one',
    describeOverflowPlan(plan) === '4 days SL, 2 days EL, 1 day LWP',
    describeOverflowPlan(plan),
  );
  check('and nothing is left unaccounted for', plan.unmetDays === 0);

  // ---------------------------------------------------------------------
  console.log('\n  3. Rule 1 and rule 18 — eligibility against the seeded policy');

  const probationer = getEligibleLeaveTypes(types, subject({ employmentStatus: 'PROBATION', dateOfJoining: day('2026-03-01') }), day('2026-07-01'));
  const confirmed = getEligibleLeaveTypes(types, subject(), day('2026-07-01'));

  check(
    `a probationer sees ${String(probationer.length)} types and a confirmed employee ${String(confirmed.length)}`,
    probationer.length < confirmed.length,
  );
  check(
    'the probationer’s entitlements are casual, sick and the official duty family (ASM-10)',
    probationer
      .filter((type) => type.deductsFromBalance)
      .every((type) => ['CL', 'SL'].includes(type.code) || type.familyCode === 'ODL'),
    probationer.map((type) => type.code).join(', '),
  );
  check(
    'and the types open to them beyond that draw on no balance, so they are not entitlements',
    probationer
      .filter((type) => !['CL', 'SL'].includes(type.code) && type.familyCode !== 'ODL')
      .every((type) => !type.deductsFromBalance),
    probationer
      .filter((type) => !['CL', 'SL'].includes(type.code) && type.familyCode !== 'ODL')
      .map((type) => type.code)
      .join(', '),
  );
  check('earned leave is not among them (ASM-16)', !probationer.some((type) => type.code === 'EL'));

  const onNotice = getEligibleLeaveTypes(types, subject({ employmentStatus: 'NOTICE_PERIOD' }), day('2026-07-01'));
  check(
    'rule 18 — during notice period only sick leave is selectable (ASM-19)',
    onNotice.length === 1 && onNotice[0]?.code === 'SL',
    onNotice.map((type) => type.code).join(', '),
  );

  const nonTeaching = evaluateEligibility(types, subject({ cadre: 'NON_TEACHING' }), day('2026-07-01'));
  const academic = nonTeaching.find((verdict) => verdict.code === 'AL');
  check(
    'ASM-11 — a non-teaching employee may apply for academic leave, but has to say why',
    academic?.eligible === true && academic.requiresJustification,
  );
  check(
    'summer vacation stays closed to them, because its cadre rule is strict',
    nonTeaching.find((verdict) => verdict.code === 'SV')?.eligible === false,
  );

  const shortService = evaluateEligibility(types, subject({ dateOfJoining: day('2024-01-01') }), day('2026-07-01'));
  check(
    'sabbatical needs seven years and says how far short two falls',
    shortService.find((verdict) => verdict.code === 'SABL')?.reasons.join(' ').includes('84 months') === true,
  );

  const noRecentWork = evaluateEligibility(types, subject({ daysWorkedInLastYear: 100 }), day('2026-07-01'));
  check(
    'maternity leave needs 160 days worked in the last twelve months',
    noRecentWork.find((verdict) => verdict.code === 'MTL')?.eligible === false,
  );

  const twoChildren = evaluateEligibility(
    types,
    subject({ careerUsage: new Map([['MTL', { days: 360, events: 2 }]]) }),
    day('2026-07-01'),
  );
  check(
    'and stops at two children',
    twoChildren.find((verdict) => verdict.code === 'MTL')?.eligible === false,
  );

  // ---------------------------------------------------------------------
  console.log('\n  4. Rules 3 and 4 — half days and the casual leave stretch');

  const oneDay: ClassifiedDay[] = [{ date: day('2026-03-10'), kind: 'FULL' }];
  check('casual leave may be taken as a half day (ASM-17)', calculateLeaveDays(cl, oneDay, { isHalfDay: true }).chargeableDays === 0.5);
  check('earned leave may not', calculateLeaveDays(el, oneDay, { isHalfDay: true }).halfDayRefused);

  const fiveDaysCasual = applyConsecutiveLimit(cl, 5);
  check(
    'a five-day casual leave splits three and two at the configured limit (ASM-08)',
    fiveDaysCasual.withinLimit === 3 && fiveDaysCasual.beyondLimit === 2,
  );
  check('the excess falls to leave without pay by default', fiveDaysCasual.behaviour === 'LWP');
  check(
    'unless the authority exercises discretion, which is offered and not assumed',
    fiveDaysCasual.overrideAvailable &&
      !fiveDaysCasual.overridden &&
      applyConsecutiveLimit(cl, 5, { authorityOverride: true }).beyondLimit === 0,
  );

  // ---------------------------------------------------------------------
  console.log('\n  5. Rules 11 to 16 against the seeded numbers');

  const teaching = calculateAccrual(el, 'TEACHING', 26);
  const nonTeachingAccrual = calculateAccrual(el, 'NON_TEACHING', 26);
  check(
    `a 26-day month earns ${String(teaching.days)} days for teaching staff and ${String(nonTeachingAccrual.days)} for non-teaching (ASM-01, ASM-02)`,
    teaching.days > 0 && nonTeachingAccrual.days > teaching.days,
  );
  check('accrual is rounded to one decimal', String(teaching.days).split('.')[1]?.length !== 2);

  const worked = calculateProration(cl, day('2026-02-16'), 2026);
  check(
    'the policy’s own worked example: joining 16 February yields 10.5 days of casual leave (ASM-18)',
    worked.days === 10.5,
    String(worked.days),
  );
  check(
    'joining a day earlier yields a full month more',
    calculateProration(cl, day('2026-02-15'), 2026).days === 11,
  );

  const capped = applyCap(el, 118, 5);
  check(
    'earned leave credited past its 120-day cap withholds the excess rather than crediting and lapsing it (ASM-03)',
    capped.credited === 2 && capped.withheld === 3,
  );

  check('casual leave lapses entirely at year end', calculateYearEnd(cl, 7).lapse === 7);
  const sickYearEnd = calculateYearEnd(sl, 34);
  check(
    'sick leave carries forward to its 30-day cap and lapses the rest',
    sickYearEnd.carryForward === 30 && sickYearEnd.lapse === 4,
  );

  check(
    'comp off earned on 1 January is gone by 2 April (rule 15)',
    !hasLapsed(coff, day('2026-01-01'), day('2026-04-01')) &&
      hasLapsed(coff, day('2026-01-01'), day('2026-04-02')),
  );

  const encashable = calculateEncashment(
    el,
    {
      dateOfJoining: day('2014-01-01'),
      accruals: [
        { accruedOn: day('2024-12-31'), days: 6 },
        { accruedOn: day('2025-01-31'), days: 4 },
      ],
    },
    day('2026-07-01'),
  );
  check(
    'twelve years’ service clears the ten-year threshold, counted from joining (ASM-04)',
    encashable.eligible && encashable.serviceYears === 12,
  );
  check(
    'but only the four days accrued after 1 January 2025 are encashable',
    encashable.encashableDays === 4,
    String(encashable.encashableDays),
  );
  const tooEarly = calculateEncashment(
    el,
    { dateOfJoining: day('2020-01-01'), accruals: [{ accruedOn: day('2025-06-30'), days: 10 }] },
    day('2026-07-01'),
  );
  check('six years’ service does not', !tooEarly.eligible);

  // ---------------------------------------------------------------------
  console.log('\n  6. Rules 6 to 10 — validating a real application');

  const context = {
    today: day('2026-03-01'),
    calculation: calculateLeaveDays(cl, [
      { date: day('2026-03-10'), kind: 'FULL' as const },
      { date: day('2026-03-11'), kind: 'FULL' as const },
    ]),
    overflow: resolveOverflow(2, [{ code: 'CL', available: 10 }]),
    neighbours: [],
    requiresJustification: false,
  };
  const application = {
    fromDate: day('2026-03-10'),
    toDate: day('2026-03-11'),
    isHalfDay: false,
    reason: 'Family commitment',
    isEmergency: false,
    emergencyReason: null,
    documentId: null,
    relieverAffiliationId: null,
    justification: null,
    authorityOverride: false,
  };

  check('a well-formed casual leave passes', validateApplication(cl, application, context).ok);

  const backdated = validateApplication(
    cl,
    { ...application, fromDate: day('2026-02-20'), toDate: day('2026-02-21') },
    context,
  );
  check(
    'rule 8 — casual leave cannot be applied for after the event (policy 3.2)',
    backdated.problems.some((problem) => problem.rule === 'BACKDATED' && problem.clause === 'Policy 3.2'),
  );

  const sickBackdated = validateApplication(
    sl,
    { ...application, fromDate: day('2026-02-20'), toDate: day('2026-02-21'), documentId: 'doc-1' },
    context,
  );
  check('but sick leave can, with a certificate', sickBackdated.ok);

  const earnedShortNotice = validateApplication(
    el,
    { ...application, fromDate: day('2026-03-04'), toDate: day('2026-03-05') },
    context,
  );
  check(
    'rule 7 — earned leave needs the seven days’ notice its configuration asks for',
    earnedShortNotice.problems.some((problem) => problem.rule === 'ADVANCE_NOTICE'),
  );

  const longSick = validateApplication(sl, application, {
    ...context,
    calculation: calculateLeaveDays(cl, [
      { date: day('2026-03-10'), kind: 'FULL' as const },
      { date: day('2026-03-11'), kind: 'FULL' as const },
      { date: day('2026-03-12'), kind: 'FULL' as const },
      { date: day('2026-03-13'), kind: 'FULL' as const },
    ]),
    overflow: resolveOverflow(4, [{ code: 'SL', available: 10 }]),
  });
  check(
    'rule 9 — sick leave beyond three days needs a certificate, three days does not',
    longSick.problems.some((problem) => problem.rule === 'DOCUMENT') &&
      validateApplication(sl, application, context).ok,
  );

  const prohibited = validateApplication(cl, application, {
    ...context,
    neighbours: [
      {
        leaveTypeCode: 'SL',
        fromDate: day('2026-03-12'),
        toDate: day('2026-03-13'),
        combinationAllowed: false,
        note: 'Casual leave may not be combined with sick leave.',
      },
    ],
  });
  check(
    'rule 6 — casual leave abutting approved sick leave is refused',
    prohibited.problems.some((problem) => problem.rule === 'COMBINATION'),
  );

  // ---------------------------------------------------------------------
  console.log('\n  7. Rule 17 — the vacation quota warns and never blocks');

  const quota = checkVacationQuota({ teachingHeadcount: 10, alreadyAway: 5, wouldAdd: 1 }, sv.minPresenceRatio);
  check('the threshold comes from the leave type, not from the engine', sv.minPresenceRatio === 0.5);
  check('dropping a department below it produces a warning', quota.belowThreshold && quota.warning !== null);
  check('and the warning says the approval may still go ahead', quota.warning?.includes('still approve') === true);
  check(
    'a type with no presence requirement says nothing',
    checkVacationQuota({ teachingHeadcount: 10, alreadyAway: 9, wouldAdd: 1 }, cl.minPresenceRatio).warning ===
      null,
  );

  // ---------------------------------------------------------------------
  console.log('\n  8. No rule reads a hardcoded number');

  const engineFiles = sourceFiles(join('src', 'modules', 'business', 'leave', 'domain'));
  // Distinctive values only. Ten is a decimal base and eleven and twelve are
  // months in a year — both appear in date arithmetic and neither is a policy
  // decision. What would be a policy decision is a hundred and twenty days of
  // earned leave or a hundred and sixty days worked, and none of those appear.
  const policyNumbers = [120, 180, 160, 90, 84, 1095, 730, 365, 30];
  const offenders: string[] = [];
  for (const file of engineFiles) {
    const source = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    for (const value of policyNumbers) {
      if (new RegExp(`(?<![\\w.])${String(value)}(?![\\w.])`).test(source)) {
        offenders.push(`${file}:${String(value)}`);
      }
    }
  }
  check(
    'no policy number appears as a literal in the rules engine',
    offenders.length === 0,
    offenders.join(', '),
  );
  check(
    'and the engine is actually there to check',
    engineFiles.length >= 6,
    `${String(engineFiles.length)} files`,
  );

  // The proof that the rules read configuration: change the configuration in
  // memory and the same function gives a different answer.
  const raisedToFive = { ...cl, maxConsecutiveDays: 5 };
  check(
    'raising the casual leave stretch to five changes what the same function returns',
    applyConsecutiveLimit(cl, 5).beyondLimit === 2 && applyConsecutiveLimit(raisedToFive, 5).beyondLimit === 0,
  );

  const countingHolidays = { ...cl, countsInterveningHolidays: true };
  check(
    'and flipping the holiday flag changes the day count for the same dates',
    calculateLeaveDays(countingHolidays, days).chargeableDays > calculateLeaveDays(cl, days).chargeableDays,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    failed += 1;
  })
  .finally(async () => {
    console.log(`\n${String(passed)} passed, ${String(failed)} failed.`);
    process.exitCode = failed === 0 ? 0 : 1;
    await db.$disconnect();
  });
