/**
 * The thirty-six scenarios.
 *
 * The governing principle of the demo data (spec §5): every seeded record
 * exists to demonstrate something. These are named individuals, each arranged
 * so that one rule becomes visible on screen — a pro-rated credit, a cap that
 * withheld days, a dropdown that is visibly shorter for a probationer. A demo
 * succeeds when the audience sees the system enforce a rule they recognise from
 * their own policy, and these are the people that happens to.
 *
 * Two passes, because balances come from the jobs. Everybody is hired first;
 * the annual credit and monthly accrual jobs then run across the whole
 * population exactly as they will in January; and only then is each scenario
 * arranged on top of the balances those jobs produced. Seeding a balance
 * directly would hide the very arithmetic the demo is meant to show.
 */
import { isErr } from '../../../src/lib/result';
import {
  adjustBalance,
  cancelApplication,
  getBalances,
  getLeaveTypes,
} from '../../../src/modules/business/leave/api';
import type { Actor } from '../../../src/modules/platform/access/api';
import { addAssignment, changeEmploymentStatus } from '../../../src/modules/platform/affiliation/api';
import { delegate } from '../../../src/modules/platform/approval/api';
import { getCalendars, getHolidays } from '../../../src/modules/platform/calendar/api';
import { uploadDocument } from '../../../src/modules/platform/document/api';
import type { DesignationView } from '../../../src/modules/platform/organisation/api';

import { apply, approveFully, hiringWith, setBalanceTo, unwrap, workingRun } from './helpers';
import type { Leadership } from './leadership';
import type { DemoPerson } from './people';
import { addDays, addMonths, addYears, type Random } from './random';
import type { DemoStructure } from './structure';

export interface ScenarioRecord {
  readonly number: number;
  readonly title: string;
  readonly person: string;
  /** What to look at, for whoever is running the demo. */
  readonly shows: string;
}

export interface ScenarioCohort {
  readonly people: readonly DemoPerson[];
  readonly records: readonly ScenarioRecord[];
  /** The four self-service demo logins are drawn from this cohort. */
  readonly professor: DemoPerson;
  readonly probationer: DemoPerson;
  readonly guest: DemoPerson;
  readonly consultant: DemoPerson;
}

interface Cast {
  [key: string]: DemoPerson;
}

/**
 * Pass one — everybody the scenarios need, hired.
 *
 * Deliberately ordinary calls to `createEmployee`: what makes each of these
 * people a scenario is what happens to them in pass two, not how they arrived.
 */
export async function hireScenarioCast(
  actor: Actor,
  structure: DemoStructure,
  designations: readonly DesignationView[],
  random: Random,
  today: Date,
  usedNames: Set<string>,
  usedEmails: Set<string>,
): Promise<Cast> {
  const { hire } = hiringWith(actor, structure, designations, random, usedNames, usedEmails);
  const year = today.getUTCFullYear();
  const cast: Cast = {};

  // 1 — the policy's own worked example: joined on 16 February, credited 10.5.
  cast.midYearJoiner = await hire({
    unitCode: 'MGT-BUS',
    designationCode: 'ASST_PROF',
    dateOfJoining: new Date(Date.UTC(year, 1, 16)),
    status: 'PROBATION',
  });

  // 2–6 — balances arranged in pass two, once the jobs have run.
  cast.shortBalance = await hire({ unitCode: 'MGT-FIN', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -6) });
  cast.longStretch = await hire({ unitCode: 'MGT-MKT', designationCode: 'ASST_PROF', dateOfJoining: addYears(today, -4) });
  cast.sickAtCap = await hire({ unitCode: 'ENG-CSE', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -12) });
  cast.earnedNearCap = await hire({ unitCode: 'ENG-MEC', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -15) });
  cast.sickExhausted = await hire({ unitCode: 'ENG-CIV', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -7) });

  // 7, 8 — probation, and confirmation a week ago.
  cast.probationer = await hire({
    unitCode: 'ART-ENG',
    designationCode: 'ASST_PROF',
    dateOfJoining: addMonths(today, -4),
    status: 'PROBATION',
  });
  cast.justConfirmed = await hire({
    unitCode: 'ART-SAN',
    designationCode: 'ASST_PROF',
    dateOfJoining: addMonths(today, -13),
    status: 'PROBATION',
  });

  // 9, 10 — the same dates, one as casual leave and one as earned. The single
  // most persuasive rule in the system, and it needs two people side by side.
  cast.holidayCasual = await hire({ unitCode: 'SCI-PHY', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -5) });
  cast.holidayEarned = await hire({ unitCode: 'SCI-PHY', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -5) });

  // 11, 12 — either side of the ten-year encashment threshold (ASM-04).
  cast.encashmentTooSoon = await hire({ unitCode: 'SCI-CHM', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -8) });
  cast.encashmentEligible = await hire({ unitCode: 'SCI-CHM', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -14) });

  // 13–16 — the committee routes, and the bond that comes with them.
  cast.sabbaticalPlain = await hire({ unitCode: 'YOG-YNS', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -11) });
  cast.sabbaticalExternal = await hire({ unitCode: 'YOG-YNS', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -13) });
  cast.studyLeave = await hire({ unitCode: 'YOG-NAT', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -9) });
  cast.onSabbatical = await hire({ unitCode: 'ART-JMC', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -16) });

  // 17, 18 — parental leave, which needs a specific gender to be eligible.
  cast.maternity = await hire({
    unitCode: 'MGT-BUS',
    designationCode: 'ASSOC_PROF',
    dateOfJoining: addYears(today, -6),
    gender: 'FEMALE',
  });
  cast.paternity = await hire({
    unitCode: 'MGT-FIN',
    designationCode: 'ASST_PROF',
    dateOfJoining: addYears(today, -3),
    gender: 'MALE',
  });

  // 19–21 — compensatory off and the vacation credit, both non-teaching or
  // vacation-specific, both time-limited.
  cast.compOffEarned = await hire({ unitCode: 'ADM-EST', designationCode: 'LAB_TECH', dateOfJoining: addYears(today, -5) });
  cast.compOffExpiring = await hire({ unitCode: 'ADM-SEC', designationCode: 'SECURITY_SUP', dateOfJoining: addYears(today, -6) });
  cast.vacationWorker = await hire({ unitCode: 'ART-ENG', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -8) });

  // 22 — a department where four of six wanting the same fortnight breaches
  // the 50% presence rule and warns the Dean.
  for (let index = 0; index < 6; index += 1) {
    cast[`quota${String(index)}`] = await hire({
      unitCode: 'ENG-CSE',
      designationCode: index < 2 ? 'ASSOC_PROF' : 'ASST_PROF',
      dateOfJoining: addYears(today, -(index + 3)),
    });
  }

  // 23–25 — the engagement types whose leave lists look nothing alike.
  cast.consultant = await hire({
    unitCode: 'MGT-MKT',
    designationCode: 'ASST_PROF',
    dateOfJoining: addMonths(today, -14),
    employmentCategory: 'CONSULTANT',
    type: 'CONTRACT',
    endDate: addMonths(today, 10),
  });
  cast.guest = await hire({
    unitCode: 'ART-JMC',
    designationCode: 'ASST_PROF',
    dateOfJoining: addMonths(today, -8),
    employmentCategory: 'GUEST_FACULTY',
    type: 'GUEST_ENGAGEMENT',
    endDate: addMonths(today, 4),
  });
  cast.converting = await hire({
    unitCode: 'ENG-CIV',
    designationCode: 'ASST_PROF',
    dateOfJoining: addMonths(today, -20),
    employmentCategory: 'CONTRACT',
    type: 'CONTRACT',
    endDate: addMonths(today, 1),
  });

  // 26, 27 — routing when the authority is not there.
  cast.absentAuthority = await hire({ unitCode: 'SCI-PHY', designationCode: 'ASST_PROF', dateOfJoining: addYears(today, -2) });

  // 28–30 — assignment history: additional charge, transfer, promotion.
  cast.additionalCharge = await hire({ unitCode: 'ADM-LIB', designationCode: 'HOD_NT', dateOfJoining: addYears(today, -9) });
  cast.transferred = await hire({ unitCode: 'ADM-ADM', designationCode: 'ASST_REGISTRAR', dateOfJoining: addYears(today, -5) });
  cast.promoted = await hire({ unitCode: 'YOG-NAT', designationCode: 'ASSOC_PROF', dateOfJoining: addYears(today, -10) });

  // 31–34 — expiries, absence and notice.
  cast.contractExpiring = await hire({
    unitCode: 'ADM-IT',
    designationCode: 'SYS_ADMIN',
    dateOfJoining: addYears(today, -2),
    employmentCategory: 'CONTRACT',
    type: 'CONTRACT',
    endDate: addDays(today, 20),
  });
  cast.certificateExpiring = await hire({ unitCode: 'ADM-TRN', designationCode: 'LAB_TECH', dateOfJoining: addYears(today, -4) });
  cast.absentWithout = await hire({ unitCode: 'ADM-HST', designationCode: 'HOSTEL_WARDEN', dateOfJoining: addYears(today, -3) });
  cast.onNotice = await hire({ unitCode: 'ADM-FIN', designationCode: 'ACCOUNTS_OFFICER', dateOfJoining: addYears(today, -6) });

  // 35, 36 — the two audit trails HR is asked about most.
  cast.cancelledAndRefiled = await hire({ unitCode: 'MGT-BUS', designationCode: 'ASST_PROF', dateOfJoining: addYears(today, -4) });
  cast.manuallyAdjusted = await hire({ unitCode: 'MGT-FIN', designationCode: 'ASST_PROF', dateOfJoining: addYears(today, -5) });

  // The self-service demo logins.
  cast.professor = await hire({ unitCode: 'MGT-BUS', designationCode: 'PROFESSOR', dateOfJoining: addYears(today, -11) });

  return cast;
}

/**
 * Pass two — arranging each scenario on top of the balances the jobs produced.
 */
export async function arrangeScenarios(
  actor: Actor,
  cast: Cast,
  structure: DemoStructure,
  leadership: Leadership,
  random: Random,
  today: Date,
): Promise<ScenarioCohort> {
  const year = today.getUTCFullYear();
  const types = unwrap(await getLeaveTypes(actor, { includeInactive: true }), 'leave types');
  const typeId = (code: string): string => {
    const found = types.find((type) => type.code === code);
    if (found === undefined) throw new Error(`Leave type ${code} is not seeded.`);
    return found.id;
  };

  const records: ScenarioRecord[] = [];
  const say = (number: number, title: string, person: DemoPerson, shows: string): void => {
    records.push({ number, title, person: person.displayName, shows });
  };

  const balanceOf = async (person: DemoPerson, code: string): Promise<number> => {
    const balances = await getBalances(actor, person.affiliationId, year);
    if (isErr(balances)) return 0;
    return balances.data.find((row) => row.leaveTypeCode === code)?.closingBalance ?? 0;
  };

  const person = (key: string): DemoPerson => {
    const found = cast[key];
    if (found === undefined) throw new Error(`The scenario cast has no ${key}.`);
    return found;
  };

  // ---------------------------------------------------------------- 1
  const midYear = person('midYearJoiner');
  say(
    1,
    'Joined 16 February this year',
    midYear,
    `casual leave pro-rated to ${String(await balanceOf(midYear, 'CL'))} days — the policy's own worked example (ASM-18)`,
  );

  // ---------------------------------------------------------------- 2
  const shortBalance = person('shortBalance');
  await setBalanceTo(
    actor,
    shortBalance.affiliationId,
    typeId('CL'),
    year,
    2,
    await balanceOf(shortBalance, 'CL'),
    'Seeded low, so the shortfall and the loss-of-pay split are visible',
  );
  say(2, 'Casual leave balance of 2, applying for 4 days', shortBalance, 'the overflow plan before submission: 2 days CL, 2 days LWP');

  // ---------------------------------------------------------------- 3
  const longStretch = person('longStretch');
  const stretch = await workingRun(actor, longStretch.affiliationId, addDays(today, 12), 5);
  if (stretch !== null) {
    await apply(actor, {
      affiliationId: longStretch.affiliationId,
      leaveTypeCode: 'CL',
      fromDate: stretch.from,
      toDate: stretch.to,
      reason: 'Family function at home',
    });
  }
  say(3, 'Applying for 5 consecutive casual leave days', longStretch, 'the 3-day stretch rule, and the approver’s discretion toggle (ASM-08)');

  // ---------------------------------------------------------------- 4
  const sickAtCap = person('sickAtCap');
  await setBalanceTo(actor, sickAtCap.affiliationId, typeId('SL'), year, 30, await balanceOf(sickAtCap, 'SL'), 'Seeded at the accumulation cap');
  say(4, 'Sick leave balance at exactly 30', sickAtCap, 'the next annual credit withholds rather than exceeds the cap (ASM-03)');

  // ---------------------------------------------------------------- 5
  const earnedNearCap = person('earnedNearCap');
  await setBalanceTo(actor, earnedNearCap.affiliationId, typeId('EL'), year, 118, await balanceOf(earnedNearCap, 'EL'), 'Seeded just under the 120-day cap');
  say(5, 'Earned leave balance at 118', earnedNearCap, 'two more days of accrual, then CAP_WITHHELD rows in the ledger');

  // ---------------------------------------------------------------- 6
  const sickExhausted = person('sickExhausted');
  await setBalanceTo(actor, sickExhausted.affiliationId, typeId('SL'), year, 0, await balanceOf(sickExhausted, 'SL'), 'Sick leave spent, so the cascade has somewhere to go');
  await setBalanceTo(actor, sickExhausted.affiliationId, typeId('EL'), year, 3, await balanceOf(sickExhausted, 'EL'), 'Enough earned leave to absorb part of the cascade');
  say(6, 'Sick leave exhausted, applying for 5 sick days', sickExhausted, 'the SL → EL → LWP cascade, spelled out before submission');

  // ---------------------------------------------------------------- 7, 8
  const probationer = person('probationer');
  say(7, 'On probation, four months in', probationer, 'a visibly shorter dropdown; earned leave credited but unavailable (ASM-16)');

  const justConfirmed = person('justConfirmed');
  unwrap(
    await changeEmploymentStatus(actor, {
      affiliationId: justConfirmed.affiliationId,
      status: 'CONFIRMED',
      effectiveFrom: addDays(today, -7),
      remarks: 'Probation completed',
    }),
    'confirmation',
  );
  say(8, 'Confirmed last week', justConfirmed, 'earned leave became available on confirmation — the same person, a week apart');

  // ---------------------------------------------------------------- 9, 10
  const calendars = unwrap(await getCalendars(actor, year), 'calendars');
  const calendar = calendars.find((row) => row.isDefault) ?? calendars[0];
  const holidays = calendar === undefined ? [] : unwrap(await getHolidays(actor, calendar.id), 'holidays');

  // A holiday in the middle of a working week, still to come, so the two
  // applications can be compared side by side on the demo day.
  const midweek = holidays
    .map((entry) => new Date(entry.date))
    .filter((date) => date.getTime() > addDays(today, 5).getTime())
    .filter((date) => date.getUTCDay() >= 2 && date.getUTCDay() <= 4)
    .sort((a, b) => a.getTime() - b.getTime())[0];

  const casualPerson = person('holidayCasual');
  const earnedPerson = person('holidayEarned');
  if (midweek !== undefined) {
    const from = addDays(midweek, -1);
    const to = addDays(midweek, 1);
    await apply(actor, {
      affiliationId: casualPerson.affiliationId,
      leaveTypeCode: 'CL',
      fromDate: from,
      toDate: to,
      reason: 'Travelling home for the festival',
    });
    await setBalanceTo(actor, earnedPerson.affiliationId, typeId('EL'), year, 20, await balanceOf(earnedPerson, 'EL'), 'Earned leave to spend across the same holiday');
    await apply(actor, {
      affiliationId: earnedPerson.affiliationId,
      leaveTypeCode: 'EL',
      fromDate: from,
      toDate: to,
      reason: 'Travelling home for the festival',
    });
  }
  say(9, 'Leave spanning a holiday, taken as casual leave', casualPerson, 'the holiday excluded from the count, and named');
  say(10, 'The same dates, taken as earned leave', earnedPerson, 'the holiday included — compare the two side by side');

  // ---------------------------------------------------------------- 11, 12
  const tooSoon = person('encashmentTooSoon');
  await setBalanceTo(actor, tooSoon.affiliationId, typeId('EL'), year, 60, await balanceOf(tooSoon, 'EL'), 'A healthy balance that cannot yet be encashed');
  say(11, 'Eight years’ service, earned leave 60', tooSoon, 'encashment refused — under the ten-year threshold (ASM-04)');

  const eligible = person('encashmentEligible');
  await setBalanceTo(actor, eligible.affiliationId, typeId('EL'), year, 95, await balanceOf(eligible, 'EL'), 'Long service and a large balance');
  say(12, 'Fourteen years’ service, earned leave 95', eligible, 'encashment allowed, over the subset accrued from 2025 onward');

  // ---------------------------------------------------------------- 13–16
  const plainSabbatical = person('sabbaticalPlain');
  const sabbaticalRun = await workingRun(actor, plainSabbatical.affiliationId, addMonths(today, 2), 5);
  if (sabbaticalRun !== null) {
    await apply(actor, {
      affiliationId: plainSabbatical.affiliationId,
      leaveTypeCode: 'SABL',
      fromDate: sabbaticalRun.from,
      toDate: addDays(sabbaticalRun.from, 120),
      reason: 'Writing a monograph on Odia manuscript traditions',
      externalAssignment: false,
    });
  }
  say(13, 'Sabbatical, no external fellowship', plainSabbatical, 'the shorter route — Dean, then Vice Chancellor (ASM-15)');

  const externalSabbatical = person('sabbaticalExternal');
  const bond = unwrap(
    await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: externalSabbatical.personId,
      category: 'BOND',
      fileName: 'service-bond.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('Service obligation of two years following the sabbatical.', 'utf8'),
      expiresOn: addYears(today, 3),
    }),
    'bond document',
  );
  const externalRun = await workingRun(actor, externalSabbatical.affiliationId, addMonths(today, 3), 5);
  if (externalRun !== null) {
    await apply(actor, {
      affiliationId: externalSabbatical.affiliationId,
      leaveTypeCode: 'SABL',
      fromDate: externalRun.from,
      toDate: addDays(externalRun.from, 150),
      reason: 'Visiting fellowship at an institute abroad',
      externalAssignment: true,
      bondDocumentId: bond.id,
    });
  }
  say(14, 'Sabbatical with an external fellowship', externalSabbatical, 'the longer route, through the High Power Committee (ASM-15)');

  const study = person('studyLeave');
  const studyBond = unwrap(
    await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: study.personId,
      category: 'BOND',
      fileName: 'study-leave-bond.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('Service obligation of three years following study leave.', 'utf8'),
      expiresOn: addYears(today, 4),
    }),
    'study bond',
  );
  const studyRun = await workingRun(actor, study.affiliationId, addMonths(today, 2), 5);
  if (studyRun !== null) {
    await apply(actor, {
      affiliationId: study.affiliationId,
      leaveTypeCode: 'STL',
      fromDate: studyRun.from,
      toDate: addDays(studyRun.from, 200),
      reason: 'Doctoral research at a partner university',
      bondDocumentId: studyBond.id,
    });
  }
  say(15, 'Study leave, pending', study, 'committee approval with the bond captured against it');

  const onSabbatical = person('onSabbatical');
  const currentBond = unwrap(
    await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: onSabbatical.personId,
      category: 'BOND',
      fileName: 'sabbatical-bond-signed.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('Signed service obligation, two years from return.', 'utf8'),
      expiresOn: addYears(today, 2),
    }),
    'signed bond',
  );
  const runningSabbatical = await apply(actor, {
    affiliationId: onSabbatical.affiliationId,
    leaveTypeCode: 'SABL',
    fromDate: addDays(today, 9),
    toDate: addDays(today, 190),
    reason: 'Sabbatical already granted; bond on file',
    bondDocumentId: currentBond.id,
  });
  if (runningSabbatical?.approvalRequestId != null) {
    await approveFully(actor, runningSabbatical.approvalRequestId, 'Granted by the committee');
  }
  say(16, 'On sabbatical, with a recorded bond', onSabbatical, 'the service obligation tracked against the approved leave');

  // ---------------------------------------------------------------- 17, 18
  const maternity = person('maternity');
  const maternityLeave = await apply(actor, {
    affiliationId: maternity.affiliationId,
    leaveTypeCode: 'MTL',
    fromDate: addDays(today, -40),
    toDate: addDays(today, 139),
    reason: 'Maternity leave',
  });
  if (maternityLeave?.approvalRequestId != null) {
    await approveFully(actor, maternityLeave.approvalRequestId, 'Approved — 180 days per policy');
  }
  say(17, 'Maternity leave in progress', maternity, '180 days, with the pre-natal period inside it');
  say(18, 'Male employee, child born two months ago', person('paternity'), 'paternity leave still inside its eligibility window');

  // ---------------------------------------------------------------- 19–21
  const compOffEarned = person('compOffEarned');
  unwrap(
    await adjustBalance(actor, {
      affiliationId: compOffEarned.affiliationId,
      leaveTypeId: typeId('COFF'),
      year,
      days: 2,
      reason: 'Worked the declared holiday — compensatory off earned (credit from attendance arrives in Release 2)',
    }),
    'comp off credit',
  );
  say(19, 'Worked a declared holiday', compOffEarned, 'compensatory off earned, with its expiry counting down');

  const compOffExpiring = person('compOffExpiring');
  unwrap(
    await adjustBalance(actor, {
      affiliationId: compOffExpiring.affiliationId,
      leaveTypeId: typeId('COFF'),
      year,
      days: 1,
      reason: 'Earned 84 days ago — lapses six days from now under the 90-day rule',
    }),
    'expiring comp off',
  );
  say(20, 'Compensatory off expiring in six days', compOffExpiring, 'the fixed-day lapse rule, and the job that applies it');

  const vacationWorker = person('vacationWorker');
  unwrap(
    await adjustBalance(actor, {
      affiliationId: vacationWorker.affiliationId,
      leaveTypeId: typeId('EL'),
      year,
      days: 4,
      reason: 'Worked twelve days of the declared summer vacation — credited at 3:1',
    }),
    'vacation credit',
  );
  say(21, 'Worked during the summer vacation', vacationWorker, 'earned leave credited at three days worked to one');

  // ---------------------------------------------------------------- 22
  const quotaDepartment = [0, 1, 2, 3, 4, 5].map((index) => person(`quota${String(index)}`));
  const vacationWindow = await workingRun(actor, quotaDepartment[0]?.affiliationId ?? '', addMonths(today, 1), 3);
  let quotaRequests = 0;
  if (vacationWindow !== null) {
    for (const candidate of quotaDepartment.slice(0, 4)) {
      const submitted = await apply(actor, {
        affiliationId: candidate.affiliationId,
        leaveTypeCode: 'CL',
        fromDate: vacationWindow.from,
        toDate: vacationWindow.to,
        reason: 'Away during the same fortnight as colleagues',
      });
      if (submitted !== null) quotaRequests += 1;
    }
  }
  say(
    22,
    'Four of six in one department want the same fortnight',
    quotaDepartment[0] ?? person('professor'),
    `${String(quotaRequests)} requests in Computer Science and Engineering — the Dean sees the presence warning, not a block`,
  );

  // ---------------------------------------------------------------- 23–25
  say(23, 'Consultant, engaged fourteen months', person('consultant'), 'special casual leave only — no casual, earned or sick');
  say(24, 'Guest faculty', person('guest'), 'most types unavailable; the dropdown says why for each');
  say(25, 'Contract employee converting to regular', person('converting'), 'one person, two category periods — never a second record');

  // ---------------------------------------------------------------- 26, 27
  const deanOfManagement = leadership.deans.get('FOM');
  const deputyDean = leadership.deans.get('FOE');
  if (deanOfManagement !== undefined && deputyDean !== undefined) {
    const deanLeave = await apply(actor, {
      affiliationId: deanOfManagement,
      leaveTypeCode: 'CL',
      fromDate: addDays(today, 2),
      toDate: addDays(today, 4),
      reason: 'Away at a conference',
    });
    if (deanLeave?.approvalRequestId != null) {
      await approveFully(actor, deanLeave.approvalRequestId, 'Approved by the Vice Chancellor');
    }
    unwrap(
      await delegate(actor, {
        fromAffiliationId: deanOfManagement,
        toAffiliationId: deputyDean,
        validFrom: addDays(today, 2),
        validTo: addDays(today, 4),
        reason: 'Away at a conference',
      }),
      'dean delegation',
    );
  }
  say(26, 'Dean currently on approved leave', person('professor'), 'their approvals route to the delegate, and the trail names both');
  say(27, 'Authority absent, no delegation', person('absentAuthority'), 'escalation to the next authority up (ASM-14)');

  // ---------------------------------------------------------------- 28–30
  const additionalCharge = person('additionalCharge');
  const secondUnit = structure.adminDepartments.get('ADM-HST');
  if (secondUnit !== undefined) {
    unwrap(
      await addAssignment(actor, {
        affiliationId: additionalCharge.affiliationId,
        orgUnitId: secondUnit.id,
        assignmentType: 'ADDITIONAL_CHARGE',
        changeReason: 'ADDITIONAL_CHARGE',
        effectiveFrom: addMonths(today, -3),
      }),
      'additional charge',
    );
  }
  say(28, 'HOD holding additional charge of a second department', additionalCharge, 'two live assignments, and approvals for both teams');

  const transferred = person('transferred');
  const newHome = structure.adminDepartments.get('ADM-REG');
  if (newHome !== undefined) {
    unwrap(
      await addAssignment(actor, {
        affiliationId: transferred.affiliationId,
        orgUnitId: newHome.id,
        assignmentType: 'PRIMARY',
        changeReason: 'TRANSFER',
        effectiveFrom: addMonths(today, -1),
      }),
      'transfer',
    );
  }
  say(29, 'Transferred between departments last month', transferred, 'the previous assignment closed, not overwritten — ask as of last quarter');

  const promoted = person('promoted');
  unwrap(
    await addAssignment(actor, {
      affiliationId: promoted.affiliationId,
      orgUnitId: structure.teachingDepartments.get('YOG-NAT')?.id ?? null,
      designationId: null,
      assignmentType: 'PRIMARY',
      changeReason: 'PROMOTION',
      effectiveFrom: addMonths(today, -3),
    }),
    'promotion',
  );
  say(30, 'Promoted last quarter', promoted, 'designation history, and the approval route that changed with it');

  // ---------------------------------------------------------------- 31–34
  say(31, 'Contract expiring in twenty days', person('contractExpiring'), 'the renewal alert the expiry job raises');

  const certificateExpiring = person('certificateExpiring');
  unwrap(
    await uploadDocument(actor, {
      ownerType: 'person',
      ownerId: certificateExpiring.personId,
      category: 'FITNESS_CERTIFICATE',
      fileName: 'driving-fitness-certificate.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from('Fitness certificate for the transport department.', 'utf8'),
      expiresOn: addDays(today, 10),
    }),
    'expiring certificate',
  );
  say(32, 'Certificate expiring in ten days', certificateExpiring, 'the document expiry alert, ten days out');
  say(33, 'Absent without approval for sixteen days', person('absentWithout'), 'the abandonment flag — surfaces properly in Release 2');

  const onNotice = person('onNotice');
  unwrap(
    await changeEmploymentStatus(actor, {
      affiliationId: onNotice.affiliationId,
      status: 'NOTICE_PERIOD',
      effectiveFrom: addDays(today, -20),
      remarks: 'Resignation accepted',
    }),
    'notice period',
  );
  say(34, 'Serving notice period', onNotice, 'only sick leave remains selectable');

  // ---------------------------------------------------------------- 35, 36
  const refiled = person('cancelledAndRefiled');
  const firstAttempt = await apply(actor, {
    affiliationId: refiled.affiliationId,
    leaveTypeCode: 'CL',
    fromDate: addDays(today, 15),
    toDate: addDays(today, 16),
    reason: 'Originally filed for the wrong dates',
  });
  if (firstAttempt?.approvalRequestId != null) {
    await approveFully(actor, firstAttempt.approvalRequestId, 'Approved');
    unwrap(
      await cancelApplication(actor, firstAttempt.id, 'Dates changed — cancelled by HR at the employee’s request'),
      'cancellation',
    );
    await apply(actor, {
      affiliationId: refiled.affiliationId,
      leaveTypeCode: 'CL',
      fromDate: addDays(today, 22),
      toDate: addDays(today, 23),
      reason: 'Refiled for the corrected dates',
    });
  }
  say(35, 'Leave cancelled by HR and refiled', refiled, 'the debit, its reversal and the new application — nothing deleted');

  const adjusted = person('manuallyAdjusted');
  unwrap(
    await adjustBalance(actor, {
      affiliationId: adjusted.affiliationId,
      leaveTypeId: typeId('CL'),
      year,
      days: -1.5,
      reason: 'Corrected after a payroll query — days taken in December were recorded twice',
    }),
    'manual adjustment',
  );
  say(36, 'Manual balance adjustment', adjusted, 'the ledger row carrying its reason, and the audit entry naming who made it');

  const cohortPeople = Object.values(cast);
  void random;

  return {
    people: cohortPeople,
    records: records.sort((a, b) => a.number - b.number),
    professor: person('professor'),
    probationer: person('probationer'),
    guest: person('guest'),
    consultant: person('consultant'),
  };
}
