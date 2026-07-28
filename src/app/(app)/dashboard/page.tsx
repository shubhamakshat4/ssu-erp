import Link from 'next/link';

import { humanise } from '@/components/field';
import { describeAgeing, formatDay } from '@/lib/approval-format';
import { isErr } from '@/lib/result';
import { getCurrentActor, getOwnAffiliationId } from '@/lib/session';
import {
  getBalances,
  getHeadcountBreakdown,
  getTeamSnapshot,
  searchLeave,
} from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { getPendingFor } from '@/modules/platform/approval/api';
import { getExpiringDocuments } from '@/modules/platform/document/api';
import { getOrgTree } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../error-panel';
import { Section } from '../section';

export const dynamic = 'force-dynamic';

/**
 * One dashboard, assembled from what the reader is allowed to see.
 *
 * The PRD names four — employee, manager, HR and leadership — but they are not
 * four screens. They are the same screen showing more as the reader's
 * permissions widen: everybody gets their own balances and their own queue; an
 * approver additionally gets their team; HR gets the headcount and the expiring
 * documents. Four routes would mean four places for the same figure to drift.
 */
export default async function DashboardPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const year = new Date().getUTCFullYear();
  const affiliationId = await getOwnAffiliationId();
  const canSeeTeam = actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL);
  const canSeeHeadcount = actor.data.permissions.has(PERMISSIONS.EMPLOYEE_READ);

  const [balances, mine, queue, team, headcount, expiring, tree] = await Promise.all([
    affiliationId === null ? null : getBalances(actor.data, affiliationId, year),
    searchLeave(actor.data, { pageSize: 5 }),
    affiliationId === null ? null : getPendingFor(actor.data, affiliationId),
    canSeeTeam ? getTeamSnapshot(actor.data) : null,
    canSeeHeadcount ? getHeadcountBreakdown(actor.data) : null,
    actor.data.permissions.has(PERMISSIONS.DOCUMENT_READ)
      ? getExpiringDocuments(actor.data, 30)
      : null,
    canSeeHeadcount ? getOrgTree(actor.data) : null,
  ]);

  const unitNames = new Map<string, string>();
  if (tree !== null && !isErr(tree)) {
    const walk = (nodes: readonly { unit: { id: string; name: string }; children: readonly unknown[] }[]): void => {
      for (const node of nodes) {
        unitNames.set(node.unit.id, node.unit.name);
        walk(node.children as never);
      }
    };
    walk(tree.data);
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {actor.data.displayName === 'System' ? 'Dashboard' : `Good day, ${actor.data.displayName}`}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Everything below is scoped to what you may see.
        </p>
      </div>

      {/* ---------------------------------------------------------- mine */}
      {balances !== null && !isErr(balances) && balances.data.length > 0 && (
        <Section title="My balances" description={`As at today, for ${String(year)}.`}>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {balances.data
              .filter((balance) => balance.closingBalance > 0 || balance.availed > 0)
              .map((balance) => (
                <div key={balance.leaveTypeId} className="border-border rounded-lg border px-4 py-3">
                  <p className="text-muted-foreground font-mono text-xs">{balance.leaveTypeCode}</p>
                  <p className="mt-1 text-2xl font-semibold tracking-tight">{balance.available}</p>
                  <p className="text-muted-foreground text-xs">
                    available · {balance.availed} taken
                    {balance.reserved > 0 && ` · ${String(balance.reserved)} held`}
                  </p>
                </div>
              ))}
          </div>
          <p className="mt-4 text-sm">
            <Link href="/leave/balance" className="underline underline-offset-4">
              The ledger behind these figures
            </Link>
          </p>
        </Section>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        {queue !== null && !isErr(queue) && (
          <Section
            title="Waiting on me"
            description={queue.data.length === 0 ? 'Nothing needs your decision.' : 'Oldest first.'}
          >
            {queue.data.length === 0 ? (
              <p className="text-muted-foreground text-sm">Your approvals queue is empty.</p>
            ) : (
              <>
                <ul className="space-y-2 text-sm">
                  {[...queue.data]
                    .sort((a, b) => a.waitingSince.getTime() - b.waitingSince.getTime())
                    .slice(0, 5)
                    .map((row) => (
                      <li key={row.actionId} className="flex items-baseline justify-between gap-3">
                        <Link href={`/approvals/${row.request.id}`} className="underline-offset-4 hover:underline">
                          {row.stepName}
                        </Link>
                        <span className={`text-xs ${row.isOverdue ? 'font-medium text-amber-700' : 'text-muted-foreground'}`}>
                          {describeAgeing(row.waitingSince)}
                        </span>
                      </li>
                    ))}
                </ul>
                <p className="mt-4 text-sm">
                  <Link href="/approvals" className="underline underline-offset-4">
                    All {queue.data.length} waiting
                  </Link>
                </p>
              </>
            )}
          </Section>
        )}

        {!isErr(mine) && (
          <Section title="My recent leave">
            {mine.data.length === 0 ? (
              <p className="text-muted-foreground text-sm">You have not applied for any leave.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {mine.data.slice(0, 5).map((application) => (
                  <li key={application.id} className="flex items-baseline justify-between gap-3">
                    <Link href={`/leave/${application.id}`} className="underline-offset-4 hover:underline">
                      <span className="font-mono text-xs">{application.leaveTypeCode}</span>{' '}
                      {formatDay(application.fromDate)}
                    </Link>
                    <span className="text-muted-foreground text-xs">{humanise(application.status)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>

      {/* ---------------------------------------------------------- team */}
      {team !== null && !isErr(team) && (
        <Section
          title="My team today"
          description={`${String(team.data.headcount)} people in scope · ${String(team.data.approvedThisMonth)} days taken this month`}
        >
          {team.data.awayToday.length === 0 ? (
            <p className="text-muted-foreground text-sm">Nobody is away today.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {team.data.awayToday.map((row) => (
                <li key={row.affiliationId}>
                  {row.name} — <span className="font-mono text-xs">{row.leaveTypeCode}</span>, back after{' '}
                  {formatDay(row.toDate)}
                </li>
              ))}
            </ul>
          )}
          {team.data.pendingApplications > 0 && (
            <p className="text-muted-foreground mt-4 text-sm">
              {team.data.pendingApplications} application
              {team.data.pendingApplications === 1 ? '' : 's'} pending across the team.
            </p>
          )}
        </Section>
      )}

      {/* ------------------------------------------------------------ HR */}
      {headcount !== null && !isErr(headcount) && (
        <div className="grid gap-8 lg:grid-cols-2">
          <Section title="Headcount" description={`${String(headcount.data.total)} people in scope`}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground text-xs uppercase">By cadre</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {Object.entries(headcount.data.byCadre).map(([cadre, count]) => (
                    <li key={cadre} className="flex justify-between gap-3">
                      <span>{humanise(cadre)}</span>
                      <span className="font-medium">{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-muted-foreground text-xs uppercase">By category</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {Object.entries(headcount.data.byCategory).map(([category, count]) => (
                    <li key={category} className="flex justify-between gap-3">
                      <span>{humanise(category)}</span>
                      <span className="font-medium">{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {headcount.data.byOrgUnit.length > 0 && (
              <>
                <p className="text-muted-foreground mt-4 text-xs uppercase">Largest departments</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {headcount.data.byOrgUnit.slice(0, 6).map((row) => (
                    <li key={row.orgUnitId} className="flex justify-between gap-3">
                      <span>{unitNames.get(row.orgUnitId) ?? 'A department'}</span>
                      <span className="font-medium">{row.count}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Section>

          {expiring !== null && !isErr(expiring) && (
            <Section
              title="Expiring in the next 30 days"
              description="Contracts and certificates the expiry job is about to raise."
            >
              {expiring.data.length === 0 ? (
                <p className="text-muted-foreground text-sm">Nothing expires in the next month.</p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {expiring.data.slice(0, 8).map((document) => (
                    <li key={document.id} className="flex items-baseline justify-between gap-3">
                      <span>
                        {document.fileName}
                        <span className="text-muted-foreground block text-xs">{humanise(document.category)}</span>
                      </span>
                      <span className="text-xs text-amber-700">
                        {document.expiresOn === null ? '' : formatDay(document.expiresOn)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
        </div>
      )}

      <p className="text-muted-foreground text-sm">
        <Link href="/reports" className="underline underline-offset-4">
          Reports
        </Link>{' '}
        go deeper than any of this.
      </p>
    </div>
  );
}
