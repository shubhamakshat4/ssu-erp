/**
 * affiliation.probationCheck — reminds HR that a probation review is due.
 *
 * The job carries the PRD's name, which reads as though it belongs to
 * platform/affiliation. It cannot: the probation end date is on the employee
 * profile, and platform must never depend on business (CLAUDE.md §2.3 rule 4).
 * So the code stays as the PRD names it — job codes are what an administrator
 * reads on the runner screen — and the implementation lives where the data is.
 *
 * A missed confirmation is not a small thing. Earned leave accrues during
 * probation but only becomes available on confirmation (ASM-16), so somebody
 * left on probation past their date is quietly losing access to leave they have
 * already earned.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { isErr, ok, type Result } from '@/lib/result';
import { getProbationsDue } from '@/modules/business/employee/application/employee.service';
import { type Actor } from '@/modules/platform/access/api';
import { getAffiliation } from '@/modules/platform/affiliation/api';
import { runJob, type JobRunView } from '@/modules/platform/masterdata/api';
import { NOTIFICATION_TEMPLATES, dispatch } from '@/modules/platform/notification/api';

export interface EmployeeJobOutcome {
  readonly run: JobRunView;
}

export async function runProbationCheck(
  actor: Actor,
  options: { withinDays?: number; asOf?: Date } = {},
): Promise<Result<EmployeeJobOutcome>> {
  const withinDays = options.withinDays ?? 30;
  const asOf = toCalendarDay(options.asOf ?? new Date());
  const horizon = new Date(asOf.getTime() + withinDays * 86_400_000);

  const result = await runJob(
    actor,
    'affiliation.probationCheck',
    { withinDays, asOf: asOf.toISOString().slice(0, 10) },
    async (recorder) => {
      const due = await getProbationsDue(actor, withinDays, asOf);
      if (isErr(due)) {
        recorder.fail(`Could not read probations: ${due.error.message}`);
        return;
      }

      recorder.note(
        `${String(due.data.length)} probations end on or before ${horizon.toISOString().slice(0, 10)}.`,
      );

      for (const profile of due.data) {
        const affiliation = await getAffiliation(actor, profile.affiliationId);
        if (isErr(affiliation)) {
          recorder.fail('could not resolve the employment', profile.affiliationId);
          continue;
        }

        const endsOn = profile.probationEndDate;
        await dispatch({
          recipientPersonId: affiliation.data.personId,
          templateCode: NOTIFICATION_TEMPLATES.PROBATION_REVIEW_DUE,
          payload: {
            probationEndDate: endsOn?.toISOString().slice(0, 10) ?? null,
            daysRemaining:
              endsOn === null ? null : Math.round((toCalendarDay(endsOn).getTime() - asOf.getTime()) / 86_400_000),
          },
          entityType: 'affiliation',
          entityId: profile.affiliationId,
        });

        recorder.succeed(
          `probation review due ${endsOn?.toISOString().slice(0, 10) ?? 'on an unrecorded date'}`,
          profile.affiliationId,
        );
      }
    },
  );

  return isErr(result) ? result : ok({ run: result.data.run });
}
