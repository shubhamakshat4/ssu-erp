/**
 * Putting the demo back the way it started.
 *
 * PRD Phase 14 asks for a reset "runnable from the admin screen so the demo can
 * be reset between audiences". What an audience actually changes is leave: they
 * apply, an approver decides, the ledger moves. What they never change is the
 * population, the org structure or the configuration — so dropping the database
 * from a web button would be a large, irreversible answer to a small question,
 * and re-seeding afterwards takes twenty minutes the next audience is waiting
 * through.
 *
 * This undoes the activity instead. Everything the seeder wrote carries a
 * marker — `seedReference` on the ledger, "Seeded history" on applications — so
 * "what has happened since" is answerable, and only that is removed. Balances
 * are then rebuilt from the surviving ledger, which is the same recomputation
 * the reconciliation checks against.
 *
 * Guarded three ways, because it deletes: never in production, only for a
 * caller holding the job-run permission, and audited under their name.
 */
import { getConfig } from '@/lib/config';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { rebuildBalances } from '@/modules/business/leave/application/leave-jobs.service';
import {
  deleteActivitySince,
  findSeedWatermark,
} from '@/modules/business/leave/infrastructure/leave-report.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { recordAudit } from '@/modules/platform/audit/api';

export interface DemoResetOutcome {
  readonly applicationsRemoved: number;
  readonly ledgerEntriesRemoved: number;
  readonly balancesRebuilt: number;
}

export async function resetDemoActivity(actor: Actor): Promise<Result<DemoResetOutcome>> {
  if (getConfig().APP_ENV === 'production') {
    return err(
      ERROR_CODES.PERMISSION_DENIED,
      'Resetting demo activity is a development facility and is disabled on this deployment.',
    );
  }

  const allowed = requirePermission(actor, PERMISSIONS.JOB_RUN);
  if (isErr(allowed)) return allowed;

  // The watermark is the last thing the seeder wrote. Anything after it was
  // done by somebody at a keyboard, which is exactly what a reset undoes.
  const watermark = await findSeedWatermark();
  if (watermark === null) {
    return err(
      ERROR_CODES.NOT_FOUND,
      'No seeded demo data was found, so there is nothing to reset to. Run `pnpm seed` first.',
    );
  }

  const removed = await deleteActivitySince(watermark);
  const rebuilt = await rebuildBalances(actor, new Date().getUTCFullYear());

  await recordAudit(actor, [
    {
      entityType: 'demo',
      entityId: 'reset',
      action: 'DELETE',
      changedFields: {
        applicationsRemoved: { old: null, new: removed.applications },
        ledgerEntriesRemoved: { old: null, new: removed.ledger },
        since: { old: null, new: watermark.toISOString() },
      },
    },
  ]);

  return ok({
    applicationsRemoved: removed.applications,
    ledgerEntriesRemoved: removed.ledger,
    balancesRebuilt: isErr(rebuilt) ? 0 : rebuilt.data.rebuilt,
  });
}
