/**
 * The job registry — a composition root, like `session.ts` and `bootstrap.ts`.
 *
 * Every job belongs to the module whose data it touches, and no module knows
 * about any other's. But an administrator opening the job runner wants one
 * list, and a Netlify Scheduled Function wants to name a job by its code. That
 * list has to be assembled somewhere, and it cannot be inside any of the
 * modules without one of them learning about the rest.
 *
 * CLAUDE.md §7: each job is a plain exported function, callable from an admin
 * screen button — the primary route for the POC, so year-end can be demoed
 * live — and from a scheduled function for anything unattended.
 */
import type { Result } from '@/lib/result';
import { runProbationCheck } from '@/modules/business/employee/api';
import {
  runAnnualCredit,
  runCompOffExpiry,
  runMonthlyAccrual,
  runYearEndProcessing,
} from '@/modules/business/leave/api';
import type { Actor } from '@/modules/platform/access/api';
import { runApprovalSlaCheck } from '@/modules/platform/approval/api';
import { runDocumentExpiryCheck } from '@/modules/platform/document/api';
import type { JobRunView } from '@/modules/platform/masterdata/api';

/** What a job needs to be told before it can run. */
export interface JobParameter {
  readonly name: 'year' | 'month' | 'asOf' | 'withinDays';
  readonly label: string;
  readonly hint: string;
  /** Sensible starting point for the form, computed at render time. */
  readonly defaultValue: () => string;
}

export interface JobDefinition {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly parameters: readonly JobParameter[];
  readonly run: (
    actor: Actor,
    parameters: Record<string, string>,
  ) => Promise<Result<{ readonly run: JobRunView }>>;
}

const thisYear = (): string => String(new Date().getUTCFullYear());
const lastMonth = (): string => String(new Date().getUTCMonth());
const today = (): string => new Date().toISOString().slice(0, 10);

const YEAR: JobParameter = {
  name: 'year',
  label: 'Leave year',
  hint: 'The calendar year, 1 January to 31 December (ASM-20).',
  defaultValue: thisYear,
};

const MONTH: JobParameter = {
  name: 'month',
  label: 'Month',
  hint: 'January is 0. Accrual runs against the working days of that month.',
  defaultValue: lastMonth,
};

const AS_OF: JobParameter = {
  name: 'asOf',
  label: 'As of',
  hint: 'The date to judge against. Usually today.',
  defaultValue: today,
};

const WITHIN_DAYS: JobParameter = {
  name: 'withinDays',
  label: 'Look ahead (days)',
  hint: 'How far forward to look for things falling due.',
  defaultValue: () => '30',
};

const asYear = (parameters: Record<string, string>): number =>
  Number(parameters.year ?? thisYear());
const asDate = (parameters: Record<string, string>): Date =>
  parameters.asOf === undefined || parameters.asOf === ''
    ? new Date()
    : new Date(`${parameters.asOf}T00:00:00.000Z`);
const asDays = (parameters: Record<string, string>): number =>
  parameters.withinDays === undefined || parameters.withinDays === ''
    ? 30
    : Number(parameters.withinDays);

export const JOBS: readonly JobDefinition[] = [
  {
    code: 'leave.annualCredit',
    name: 'Annual leave credit',
    description:
      'Credits every fixed entitlement for the year, pro-rated for anyone who joined during it and capped at the point of credit. Running it twice credits nothing the second time.',
    parameters: [YEAR],
    run: (actor, parameters) => runAnnualCredit(actor, asYear(parameters)),
  },
  {
    code: 'leave.monthlyAccrual',
    name: 'Monthly earned leave accrual',
    description:
      "Accrues earned leave from the month's working days, divided by each cadre's divisor. Resolved through each employee's own calendar, so a department with its own holidays accrues differently.",
    parameters: [YEAR, MONTH],
    run: (actor, parameters) =>
      runMonthlyAccrual(actor, asYear(parameters), Number(parameters.month ?? lastMonth())),
  },
  {
    code: 'leave.yearEndProcessing',
    name: 'Year-end processing',
    description:
      'Closes the year: casual leave lapses, sick and earned leave carry forward within their caps, and the opening balance for the next year is written. Both halves appear in the ledger.',
    parameters: [YEAR],
    run: (actor, parameters) => runYearEndProcessing(actor, asYear(parameters)),
  },
  {
    code: 'leave.compOffExpiry',
    name: 'Compensatory off expiry',
    description:
      'Expires credits of any type configured to lapse a fixed number of days after it is earned.',
    parameters: [AS_OF],
    run: (actor, parameters) => runCompOffExpiry(actor, asDate(parameters)),
  },
  {
    code: 'document.expiryCheck',
    name: 'Document expiry check',
    description: 'Notifies owners about documents and contracts about to lapse.',
    parameters: [WITHIN_DAYS, AS_OF],
    run: (actor, parameters) =>
      runDocumentExpiryCheck(actor, { withinDays: asDays(parameters), asOf: asDate(parameters) }),
  },
  {
    code: 'affiliation.probationCheck',
    name: 'Probation review check',
    description:
      'Notifies about probations falling due. A missed confirmation quietly withholds earned leave the employee has already accrued (ASM-16).',
    parameters: [WITHIN_DAYS, AS_OF],
    run: (actor, parameters) =>
      runProbationCheck(actor, { withinDays: asDays(parameters), asOf: asDate(parameters) }),
  },
  {
    code: 'approval.slaCheck',
    name: 'Approval SLA reminders',
    description:
      "Reminds approvers who have sat past their step's service level. A nudge, not an escalation — nothing is reassigned.",
    parameters: [AS_OF],
    run: (actor, parameters) => runApprovalSlaCheck(actor, { asOf: asDate(parameters) }),
  },
];

export function findJob(code: string): JobDefinition | undefined {
  return JOBS.find((job) => job.code === code);
}
