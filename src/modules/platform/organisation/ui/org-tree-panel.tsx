'use client';

import { useState, useTransition } from 'react';

import type { AppError } from '@/lib/result';
import type { OrgTreeNode } from '@/modules/platform/organisation/api/organisation.types';
import { OrgTree } from '@/modules/platform/organisation/ui/org-tree';

/**
 * Wraps the tree with the move action and its outcome.
 *
 * A refused move — a cycle, or a backdated change — has to say so where the
 * user is looking, not on a redirected page. The server validates; this only
 * reports.
 */
export function OrgTreePanel({
  nodes,
  moveTargets,
  canManage,
  asOfLabel,
  moveAction,
}: {
  nodes: readonly OrgTreeNode[];
  moveTargets: readonly { id: string; label: string }[];
  canManage: boolean;
  asOfLabel: string;
  moveAction: (unitId: string, newParentId: string | null) => Promise<{ ok: true } | { ok: false; error: AppError }>;
}) {
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<{ kind: 'error'; error: AppError } | { kind: 'ok' } | null>(null);

  return (
    <div className="space-y-4">
      {outcome?.kind === 'error' && (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          <p className="font-medium">{outcome.error.message}</p>
          {outcome.error.details !== undefined && outcome.error.details.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {outcome.error.details.map((detail, index) => (
                <li key={index}>{detail.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {outcome?.kind === 'ok' && (
        <div role="status" className="rounded-md border border-green-600/30 bg-green-50 px-4 py-3 text-sm text-green-900">
          Unit moved. The previous position is preserved in the unit’s history.
        </div>
      )}

      <div className={pending ? 'pointer-events-none opacity-60' : ''}>
        <OrgTree
          nodes={nodes}
          moveTargets={moveTargets}
          canManage={canManage}
          asOfLabel={asOfLabel}
          onMove={(unitId, newParentId) => {
            setOutcome(null);
            startTransition(async () => {
              const result = await moveAction(unitId, newParentId);
              setOutcome(result.ok ? { kind: 'ok' } : { kind: 'error', error: result.error });
            });
          }}
        />
      </div>
    </div>
  );
}
