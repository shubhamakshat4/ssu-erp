import Link from 'next/link';

import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  LEAVE_APPLICATION_STATUSES,
  getBalances,
  searchLeave,
} from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { getActiveAffiliationsForPerson } from '@/modules/platform/affiliation/api';

import { ErrorPanel } from '../error-panel';

export const dynamic = 'force-dynamic';

const iso = (value: Date): string => value.toISOString().slice(0, 10);

const STATUS_TONE: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-900 border-amber-500/30',
  APPROVED: 'bg-green-50 text-green-900 border-green-600/30',
  REJECTED: 'bg-destructive/5 text-destructive border-destructive/30',
  RETURNED: 'bg-amber-50 text-amber-900 border-amber-500/30',
  CANCELLED: 'bg-muted text-muted-foreground border-border',
  WITHDRAWN: 'bg-muted text-muted-foreground border-border',
  DRAFT: 'bg-muted text-muted-foreground border-border',
};

export default async function MyLeavePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const status = typeof params.status === 'string' && params.status !== '' ? params.status : undefined;

  const applications = await searchLeave(actor.data, { status: status as never, pageSize: 200 });
  if (isErr(applications)) return <ErrorPanel error={applications.error} />;

  let balances: { code: string; available: number; closing: number; reserved: number }[] = [];
  if (actor.data.personId !== null) {
    const affiliations = await getActiveAffiliationsForPerson(actor.data, actor.data.personId);
    const affiliation = isErr(affiliations) ? undefined : affiliations.data[0];
    if (affiliation !== undefined) {
      const result = await getBalances(actor.data, affiliation.id, new Date().getUTCFullYear());
      if (!isErr(result)) {
        balances = result.data.map((row) => ({
          code: row.leaveTypeCode,
          available: row.available,
          closing: row.closingBalance,
          reserved: row.reserved,
        }));
      }
    }
  }

  const canSeeAll = actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">My leave</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {canSeeAll
              ? 'Every application you can see. Yours are here too.'
              : 'Your applications, and what is left of each entitlement.'}
          </p>
        </div>
        <Button asChild>
          <Link href="/leave/apply">Apply for leave</Link>
        </Button>
      </div>

      {balances.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {balances
            .filter((balance) => balance.closing !== 0 || balance.reserved !== 0)
            .map((balance) => (
              <div key={balance.code} className="border-border rounded-lg border p-4">
                <p className="text-muted-foreground font-mono text-xs">{balance.code}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight">{balance.available}</p>
                <p className="text-muted-foreground text-xs">
                  available
                  {balance.reserved > 0 && <> · {balance.reserved} held by a pending application</>}
                </p>
              </div>
            ))}
        </div>
      )}

      <form method="get" className="border-border flex flex-wrap items-end gap-3 rounded-lg border p-4">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Status</span>
          <select
            name="status"
            defaultValue={status ?? ''}
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {LEAVE_APPLICATION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {humanise(value)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="secondary">
          Apply filter
        </Button>
        <Button asChild variant="ghost">
          <Link href="/leave">Clear</Link>
        </Button>
      </form>

      {applications.data.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          <p className="font-medium">No leave applications yet.</p>
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">From</th>
                <th className="px-4 py-3 font-medium">To</th>
                <th className="px-4 py-3 font-medium">Days</th>
                <th className="px-4 py-3 font-medium">Charged as</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {applications.data.map((application) => (
                <tr key={application.id} className="hover:bg-muted/30">
                  <td className="px-4 py-3">
                    <span className="font-medium">{application.leaveTypeName}</span>
                    {application.parentApplicationId !== null && (
                      <span className="text-muted-foreground text-xs"> · extension</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">{iso(application.fromDate)}</td>
                  <td className="px-4 py-3 font-mono text-xs">{iso(application.toDate)}</td>
                  <td className="px-4 py-3">
                    {application.workingDays}
                    {application.totalDays !== application.workingDays && (
                      <span className="text-muted-foreground text-xs">
                        {' '}
                        of {application.totalDays} calendar
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {application.overflowPlan === null
                      ? '—'
                      : application.overflowPlan.segments
                          .map((segment) => `${String(segment.days)} ${segment.code}`)
                          .join(', ')}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_TONE[application.status] ?? ''}`}
                    >
                      {humanise(application.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/leave/${application.id}`}
                      className="text-sm underline-offset-4 hover:underline"
                    >
                      Open
                    </Link>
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
