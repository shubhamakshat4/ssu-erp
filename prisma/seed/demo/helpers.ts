/**
 * The small operations every scenario needs.
 *
 * Hiring somebody, giving them a balance, applying for leave and walking a
 * request through its approvals are each several service calls. Written out at
 * every one of the thirty-six scenarios they would bury what each scenario is
 * actually demonstrating, which is the only thing worth reading in that file.
 */
import { isErr, type Result } from '../../../src/lib/result';
import { createEmployee } from '../../../src/modules/business/employee/api';
import {
  adjustBalance,
  submitApplication,
  type ApplyInput,
  type LeaveApplicationView,
} from '../../../src/modules/business/leave/api';
import type { Actor } from '../../../src/modules/platform/access/api';
import type { Cadre, EmploymentCategory } from '../../../src/modules/platform/affiliation/api';
import { act, getRequest } from '../../../src/modules/platform/approval/api';
import { isWorkingDay } from '../../../src/modules/platform/calendar/api';
import type { DesignationView } from '../../../src/modules/platform/organisation/api';

import { emailLocalPart, generateName, mobileNumber, type Gender } from './names';
import type { DemoPerson } from './people';
import { addYears, withRetry, type Random } from './random';
import type { DemoStructure } from './structure';

export function unwrap<T>(result: Result<T>, what: string): T {
  if (isErr(result)) throw new Error(`${what}: ${result.error.code} ${result.error.message}`);
  return result.data;
}

export interface HireInput {
  readonly unitCode: string;
  readonly designationCode: string;
  readonly dateOfJoining: Date;
  readonly gender?: Gender;
  readonly employmentCategory?: EmploymentCategory;
  readonly type?: 'EMPLOYMENT' | 'CONTRACT' | 'GUEST_ENGAGEMENT';
  readonly status?: 'PROBATION' | 'CONFIRMED';
  readonly endDate?: Date | null;
  readonly cadre?: Cadre;
}

export interface Hiring {
  hire(input: HireInput): Promise<DemoPerson>;
}

export function hiringWith(
  actor: Actor,
  structure: DemoStructure,
  designations: readonly DesignationView[],
  random: Random,
  usedNames: Set<string>,
  usedEmails: Set<string>,
): Hiring {
  const byCode = new Map(designations.map((row) => [row.code, row]));

  return {
    async hire(input: HireInput): Promise<DemoPerson> {
      const designation = byCode.get(input.designationCode);
      if (designation === undefined) throw new Error(`Designation ${input.designationCode} is not seeded.`);

      const unit =
        structure.teachingDepartments.get(input.unitCode) ??
        structure.adminDepartments.get(input.unitCode) ??
        structure.faculties.get(input.unitCode);
      if (unit === undefined) throw new Error(`No org unit ${input.unitCode}.`);

      const gender = input.gender ?? (random.chance(0.45) ? 'FEMALE' : 'MALE');
      const name = generateName(random, gender, usedNames);
      const officialEmail = `${emailLocalPart(name, usedEmails)}@srisriuniversity.edu.in`;
      const cadre = input.cadre ?? designation.cadre;

      const created = unwrap(
        await withRetry(() =>
          createEmployee(actor, {
          firstName: name.firstName,
          middleName: name.middleName,
          lastName: name.lastName,
          dateOfBirth: addYears(input.dateOfJoining, -random.int(26, 44)),
          gender,
          personalMobile: mobileNumber(random),
          type: input.type ?? 'EMPLOYMENT',
          employmentCategory: input.employmentCategory ?? 'REGULAR',
          cadre,
          dateOfJoining: input.dateOfJoining,
          endDate: input.endDate ?? null,
          legalEntityId: structure.legalEntityId,
          orgUnitId: unit.id,
          designationId: designation.id,
          gradeId: designation.gradeId,
          locationId: structure.locationIds[0] ?? null,
          initialStatus: input.status ?? 'CONFIRMED',
            officialEmail,
            officialMobile: mobileNumber(random),
          }),
        ),
        `hire ${name.firstName} ${name.lastName}`,
      );

      return {
        ...created,
        displayName: `${name.firstName} ${name.lastName}`,
        gender,
        cadre,
        employmentCategory: input.employmentCategory ?? 'REGULAR',
        orgUnitCode: input.unitCode,
        designationCode: input.designationCode,
        dateOfJoining: input.dateOfJoining,
        officialEmail,
        status: input.status ?? 'CONFIRMED',
      };
    },
  };
}

/**
 * Moves a balance to an exact figure.
 *
 * The scenarios need "sick leave at exactly 30" and "earned leave at 118" —
 * the numbers where a cap or a threshold becomes visible. Reaching them by
 * adjustment rather than by writing the balance keeps the ledger authoritative:
 * every figure on screen is still the sum of the rows beneath it, and the
 * adjustment carries a reason saying it was seeded.
 */
export async function setBalanceTo(
  actor: Actor,
  affiliationId: string,
  leaveTypeId: string,
  year: number,
  target: number,
  current: number,
  reason: string,
): Promise<void> {
  const difference = Math.round((target - current) * 10) / 10;
  if (Math.abs(difference) < 0.05) return;

  unwrap(
    await adjustBalance(actor, { affiliationId, leaveTypeId, year, days: difference, reason }),
    `adjust balance to ${String(target)}`,
  );
}

/**
 * Walks a request through every step of its approval.
 *
 * Acts as whoever the engine says is waiting, which is the honest way to do it:
 * a sabbatical really does pass a Dean, a committee and the Vice Chancellor,
 * and the seeded trail shows each of them in turn rather than one synthetic
 * approval standing in for the route.
 */
export async function approveFully(
  actor: Actor,
  requestId: string,
  comment: string,
): Promise<'APPROVED' | 'STUCK'> {
  for (let step = 0; step < 12; step += 1) {
    const request = unwrap(await getRequest(actor, requestId), 'approval request');
    if (request.status !== 'PENDING') return request.status === 'APPROVED' ? 'APPROVED' : 'STUCK';

    const waiting = request.actions.filter(
      (action) => action.action === null && action.sequence === request.currentStepSequence,
    );
    if (waiting.length === 0) return 'STUCK';

    for (const pending of waiting) {
      const outcome = await act(actor, {
        requestId,
        actorAffiliationId: pending.actorAffiliationId,
        action: 'APPROVE',
        comments: comment,
      });
      // A committee completes on quorum, so later members find nothing waiting.
      if (isErr(outcome)) break;
      if (outcome.data.status !== 'PENDING') return outcome.data.status === 'APPROVED' ? 'APPROVED' : 'STUCK';
    }
  }
  return 'STUCK';
}

/** Submits an application, returning the view or null when the rules refuse it. */
export async function apply(actor: Actor, input: ApplyInput): Promise<LeaveApplicationView | null> {
  const result = await submitApplication(actor, input);
  return isErr(result) ? null : result.data;
}

/**
 * A run of working days starting on or after `from`, per the calendar service.
 *
 * Nothing outside platform/calendar may decide what a working day is
 * (CLAUDE.md guardrail 6), and the seeder is no exception — a scenario placed
 * on a Sunday would be a scenario that quietly charges nothing.
 */
export async function workingRun(
  actor: Actor,
  affiliationId: string,
  from: Date,
  length: number,
  searchLimit = 60,
): Promise<{ from: Date; to: Date } | null> {
  let cursor = from;
  for (let attempt = 0; attempt < searchLimit; attempt += 1) {
    const dates = Array.from({ length }, (_, index) => new Date(cursor.getTime() + index * 86_400_000));
    const verdicts = await Promise.all(dates.map((date) => isWorkingDay(actor, affiliationId, date)));
    const last = dates[dates.length - 1];
    if (last !== undefined && verdicts.every((verdict) => !isErr(verdict) && verdict.data)) {
      return { from: cursor, to: last };
    }
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return null;
}
