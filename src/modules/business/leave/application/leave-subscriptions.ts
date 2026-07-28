/**
 * What business/leave listens for.
 *
 * platform/approval decides and publishes; business/leave hears and records the
 * consequence. The engine is never told what it is approving — that is what
 * lets lifecycle, recruitment and performance reuse it unchanged in later
 * releases (CLAUDE.md guardrail 6).
 *
 * The handler runs as the system actor. The human decision is already audited
 * under the approver's name by platform/approval; what happens here is the
 * ledger consequence of it, and attributing that to a person who never saw the
 * ledger would be a worse record, not a better one.
 */
import { events } from '@/lib/events';
import { logger } from '@/lib/logger';
import { isErr } from '@/lib/result';
import { systemActor } from '@/lib/session';
import { applyApprovalDecision } from '@/modules/business/leave/application/leave-application.service';

let registered = false;

export function registerLeaveSubscriptions(): void {
  if (registered) return;
  registered = true;

  const handle = (decision: 'APPROVED' | 'REJECTED' | 'RETURNED') => async (event: {
    payload: { requestId: string };
  }): Promise<void> => {
    const actor = systemActor({ displayName: 'Approval decision' });
    const result = await applyApprovalDecision(actor, event.payload.requestId, decision);
    if (isErr(result)) {
      logger.error('leave: could not apply an approval decision', {
        requestId: event.payload.requestId,
        decision,
        code: result.error.code,
        message: result.error.message,
      });
    }
  };

  events.subscribe('approval.request.approved', handle('APPROVED'));
  events.subscribe('approval.request.rejected', handle('REJECTED'));
  events.subscribe('approval.request.returned', handle('RETURNED'));
}

/** Test and script helper: lets a fresh process re-register after a bus reset. */
export function resetLeaveSubscriptions(): void {
  registered = false;
}
