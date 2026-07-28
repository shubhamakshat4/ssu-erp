/**
 * approval.slaCheck — reminds approvers who have sat on something too long.
 *
 * The SLA lives on the workflow step, so what counts as "too long" is
 * configuration and differs between a routine leave approval and a sabbatical
 * heading for the High Power Committee. This job does not decide it; it reads
 * `findOverdueActions`, which compares each pending action against its own
 * step's `sla_hours`.
 *
 * A reminder is a nudge, not an escalation. Nothing is reassigned and nothing
 * expires — ASM-14's escalation happens at routing time, when an approver is
 * *absent*, which is a different thing from being slow.
 */
import { isErr, ok, type Result } from '@/lib/result';
import { type Actor } from '@/modules/platform/access/api';
import { getAffiliation } from '@/modules/platform/affiliation/api';
import { findOverdueActions } from '@/modules/platform/approval/infrastructure/approval.repository';
import { runJob, type JobRunView } from '@/modules/platform/masterdata/api';
import { NOTIFICATION_TEMPLATES, dispatch } from '@/modules/platform/notification/api';

export interface ApprovalJobOutcome {
  readonly run: JobRunView;
}

export async function runApprovalSlaCheck(
  actor: Actor,
  options: { asOf?: Date } = {},
): Promise<Result<ApprovalJobOutcome>> {
  const asOf = options.asOf ?? new Date();

  const result = await runJob(actor, 'approval.slaCheck', { asOf: asOf.toISOString() }, async (recorder) => {
    const overdue = await findOverdueActions(asOf);
    recorder.note(`${String(overdue.length)} pending approvals are past their service level.`);

    // One lookup per approver rather than per action: a single person sitting
    // on six requests is one query, not six.
    const personByAffiliation = new Map<string, string | null>();

    for (const action of overdue) {
      if (!personByAffiliation.has(action.actorAffiliationId)) {
        const affiliation = await getAffiliation(actor, action.actorAffiliationId);
        personByAffiliation.set(action.actorAffiliationId, isErr(affiliation) ? null : affiliation.data.personId);
      }

      const personId = personByAffiliation.get(action.actorAffiliationId) ?? null;
      if (personId === null) {
        recorder.skip('the approver has no person record to notify', action.id);
        continue;
      }

      const hoursWaiting = Math.floor((asOf.getTime() - action.createdAt.getTime()) / 3_600_000);

      await dispatch({
        recipientPersonId: personId,
        templateCode: NOTIFICATION_TEMPLATES.APPROVAL_REMINDER,
        payload: {
          stepName: action.step.name,
          entityType: action.approvalRequest.entityType,
          waitingSince: action.createdAt.toISOString().slice(0, 10),
          hoursWaiting,
          slaHours: action.step.slaHours,
        },
        entityType: 'approval_request',
        entityId: action.approvalRequestId,
      });

      recorder.succeed(
        `reminded about ${action.step.name}, waiting ${String(hoursWaiting)} hours against an SLA of ${String(action.step.slaHours ?? 0)}`,
        action.id,
      );
    }
  });

  return isErr(result) ? result : ok({ run: result.data.run });
}
