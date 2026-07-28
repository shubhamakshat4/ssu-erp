import Link from 'next/link';

import { humanise } from '@/components/field';
import { namesForAffiliations } from '@/lib/approval-subjects';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { getPendingByApprover } from '@/modules/platform/approval/api';

import { ErrorPanel } from '../../error-panel';

export const dynamic = 'force-dynamic';

/**
 * Pending approvals, by approver, with ageing.
 *
 * A report about people rather than about requests. "Forty-one requests are
 * pending" tells nobody what to do; "this Dean has eleven, the oldest nine days
 * old, four of them past their service level" is an action. Sorted so the
 * approvers holding things up longest are at the top.
 */
export default async function PendingApprovalsReport() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.APPROVAL_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold approval access.' }} />;
  }

  const backlog = await getPendingByApprover(actor.data);
  if (isErr(backlog)) return <ErrorPanel error={backlog.error} />;

  const names = await namesForAffiliations(actor.data, [
    ...backlog.data.map((row) => row.approverAffiliationId),
    ...backlog.data.map((row) => row.actingForAffiliationId),
  ]);

  const waiting = backlog.data.reduce((sum, row) => sum + row.waiting, 0);
  const overdue = backlog.data.reduce((sum, row) => sum + row.overdue, 0);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <Link href="/reports" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Reports
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Pending approvals</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {waiting} {waiting === 1 ? 'request' : 'requests'} with {backlog.data.length}{' '}
          {backlog.data.length === 1 ? 'approver' : 'approvers'}
          {overdue > 0 && <span className="font-medium text-amber-700"> · {overdue} past their service level</span>}
        </p>
      </div>

      {backlog.data.length === 0 ? (
        <div className="border-border rounded-lg border border-dashed px-6 py-12 text-center">
          <p className="font-medium">Nothing is waiting anywhere.</p>
          <p className="text-muted-foreground mt-1 text-sm">Every request has been decided.</p>
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Approver</th>
                <th className="px-4 py-3 text-right font-medium">Waiting</th>
                <th className="px-4 py-3 text-right font-medium">Oldest</th>
                <th className="px-4 py-3 text-right font-medium">Past SLA</th>
                <th className="px-4 py-3 font-medium">About</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {backlog.data.map((row) => (
                <tr key={row.approverAffiliationId} className="hover:bg-muted/30">
                  <td className="px-4 py-3">
                    {names.get(row.approverAffiliationId) ?? 'An approver'}
                    {row.actingForAffiliationId !== null && (
                      <span className="text-muted-foreground block text-xs">
                        acting for {names.get(row.actingForAffiliationId) ?? 'a colleague'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-medium">{row.waiting}</td>
                  <td className="px-4 py-3 text-right">
                    {row.oldestDays === 0 ? 'today' : `${row.oldestDays}d`}
                  </td>
                  <td className={`px-4 py-3 text-right ${row.overdue > 0 ? 'font-medium text-amber-700' : ''}`}>
                    {row.overdue === 0 ? '—' : row.overdue}
                  </td>
                  <td className="text-muted-foreground px-4 py-3 text-xs">
                    {row.entityTypes.map((type) => humanise(type)).join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
