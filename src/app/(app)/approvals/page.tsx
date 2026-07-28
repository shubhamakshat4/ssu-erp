import Link from 'next/link';

import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { describeAgeing, describeSubjects, namesForAffiliations } from '@/lib/approval-subjects';
import { isErr } from '@/lib/result';
import { getCurrentActor, getOwnAffiliationId } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { getPendingFor } from '@/modules/platform/approval/api';

import { ErrorPanel } from '../error-panel';

export const dynamic = 'force-dynamic';

/**
 * My approvals — one queue for every module.
 *
 * The engine routes leave today and will route probation confirmations,
 * requisitions and appraisals in later releases. An approver should not have to
 * learn a new screen for each: the queue is addressed to *them*, and what each
 * row is about is resolved by `approval-subjects`, which is the only thing here
 * that knows leave exists.
 *
 * Oldest first. An approver working top-down clears what has waited longest,
 * which is also what the SLA reminder job is nagging about.
 */
export default async function ApprovalsPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.APPROVAL_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold approval access.' }} />;
  }

  const affiliationId = await getOwnAffiliationId();
  if (affiliationId === null) {
    return (
      <div className="max-w-3xl space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">My approvals</h1>
        <p className="text-muted-foreground text-sm">
          Your account is not linked to an active affiliation. Approvals are addressed to a job rather than to a
          login, so there is nothing to show until it is.
        </p>
      </div>
    );
  }

  const pending = await getPendingFor(actor.data, affiliationId);
  if (isErr(pending)) return <ErrorPanel error={pending.error} />;

  const rows = [...pending.data].sort((a, b) => a.waitingSince.getTime() - b.waitingSince.getTime());
  const subjects = await describeSubjects(
    actor.data,
    rows.map((row) => row.request),
  );
  const names = await namesForAffiliations(actor.data, [
    ...rows.map((row) => row.request.requestedByAffiliationId),
    ...rows.map((row) => row.actingForAffiliationId),
  ]);

  const now = new Date();
  const overdue = rows.filter((row) => row.isOverdue).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">My approvals</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Everything waiting on you, across every module.
            {overdue > 0 && (
              <>
                {' '}
                <span className="font-medium text-amber-700">
                  {overdue} past {overdue === 1 ? 'its' : 'their'} service level.
                </span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary">
            <Link href="/approvals/delegations">My delegations</Link>
          </Button>
          {actor.data.permissions.has(PERMISSIONS.APPROVAL_MANAGE) && (
            <>
              <Button asChild variant="secondary">
                <Link href="/approvals/simulator">Route simulator</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href="/approvals/committees">Committees</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href="/approvals/workflows">Workflows</Link>
              </Button>
            </>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="border-border rounded-lg border border-dashed px-6 py-12 text-center">
          <p className="font-medium">Nothing is waiting on you.</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Requests appear here the moment they are routed to you, or to somebody who has delegated to you.
          </p>
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Waiting</th>
                <th className="px-4 py-3 font-medium">What</th>
                <th className="px-4 py-3 font-medium">Who</th>
                <th className="px-4 py-3 font-medium">Step</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((row) => {
                const subject = subjects.get(row.request.id);
                const applicant = names.get(row.request.requestedByAffiliationId) ?? 'An employee';
                const actingFor =
                  row.actingForAffiliationId === null ? null : (names.get(row.actingForAffiliationId) ?? 'a colleague');

                return (
                  <tr key={row.actionId} className="hover:bg-muted/30 align-top">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={row.isOverdue ? 'font-medium text-amber-700' : ''}>
                        {describeAgeing(row.waitingSince, now)}
                      </span>
                      {row.slaHours !== null && (
                        <p className="text-muted-foreground text-xs">
                          {row.isOverdue ? 'past' : 'within'} {row.slaHours}h
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{subject?.title ?? 'A request'}</p>
                      <p className="text-muted-foreground text-xs">{subject?.kind ?? humanise(row.request.entityType)}</p>
                      {row.request.routingFallback && (
                        <p className="mt-1 text-xs text-amber-700">
                          Routed by fallback — {row.request.routingNote ?? 'no mapped authority'}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {applicant}
                      {actingFor !== null && (
                        <p className="text-muted-foreground text-xs">you are acting for {actingFor}</p>
                      )}
                    </td>
                    <td className="text-muted-foreground px-4 py-3 text-xs">{row.stepName}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <Link
                        href={`/approvals/${row.request.id}`}
                        className="text-sm underline-offset-4 hover:underline"
                      >
                        Decide
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
