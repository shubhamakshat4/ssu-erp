import Link from 'next/link';

import { humanise } from '@/components/field';
import { formatDay } from '@/lib/approval-format';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { LEAVE_APPLICATION_STATUSES, getLeaveRegister } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import type { Cadre } from '@/modules/platform/affiliation/api';
import { getOrgTree } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { ReportFilters, text, type UnitOption } from '../filters';

export const dynamic = 'force-dynamic';

const iso = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * The leave register.
 *
 * Every application touching the period, whatever became of it. Cancelled and
 * rejected rows are deliberately included: the register is the record HR is
 * asked to produce, and one that quietly omitted a withdrawn application would
 * be answering a different question from the one asked.
 */
export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'The register is for HR and approvers.' }} />;
  }

  const today = new Date();
  const from = new Date(text(params, 'from') ?? new Date(Date.UTC(today.getUTCFullYear(), 0, 1)).toISOString().slice(0, 10));
  const to = new Date(text(params, 'to') ?? new Date(Date.UTC(today.getUTCFullYear(), 11, 31)).toISOString().slice(0, 10));
  const orgUnitId = text(params, 'orgUnitId');
  const cadre = text(params, 'cadre');
  const status = text(params, 'status');

  const [register, tree] = await Promise.all([
    getLeaveRegister(actor.data, {
      from,
      to,
      ...(orgUnitId === undefined ? {} : { orgUnitIds: [orgUnitId] }),
      ...(cadre === undefined ? {} : { cadre: cadre as Cadre }),
      ...(status === undefined ? {} : { status }),
    }),
    getOrgTree(actor.data),
  ]);
  if (isErr(register)) return <ErrorPanel error={register.error} />;

  const units: UnitOption[] = isErr(tree)
    ? []
    : flatten(tree.data).map((unit) => ({ id: unit.id, label: `${'— '.repeat(unit.depth)}${unit.name}` }));

  const totalDays = register.data.reduce((sum, row) => sum + row.workingDays, 0);

  return (
    <div className="space-y-8">
      <div>
        <Link href="/reports" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Reports
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Leave register</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {register.data.length} {register.data.length === 1 ? 'application' : 'applications'} touching{' '}
          {formatDay(from)} to {formatDay(to)} · {Math.round(totalDays * 10) / 10} chargeable days
        </p>
      </div>

      <ReportFilters
        action="/reports/register"
        units={units}
        selectedUnit={orgUnitId}
        cadre={cadre}
        extra={
          <>
            <label className="space-y-1.5">
              <span className="text-sm font-medium">From</span>
              <input
                name="from"
                type="date"
                defaultValue={iso(from)}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-sm font-medium">To</span>
              <input
                name="to"
                type="date"
                defaultValue={iso(to)}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-sm font-medium">Status</span>
              <select
                name="status"
                defaultValue={status ?? ''}
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              >
                <option value="">Any</option>
                {LEAVE_APPLICATION_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {humanise(value)}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
      />

      {register.data.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          No applications touch that period.
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Dates</th>
                <th className="px-4 py-3 text-right font-medium">Days</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {register.data.map((row) => (
                <tr key={row.id} className="hover:bg-muted/30">
                  <td className="px-4 py-3">{row.name}</td>
                  <td className="px-4 py-3 font-mono text-xs">{row.leaveTypeCode}</td>
                  <td className="px-4 py-3 text-xs">
                    {formatDay(row.fromDate)} → {formatDay(row.toDate)}
                  </td>
                  <td className="px-4 py-3 text-right">{row.workingDays}</td>
                  <td className="px-4 py-3 text-xs">{humanise(row.status)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/leave/${row.id}`} className="text-sm underline-offset-4 hover:underline">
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

function flatten(
  nodes: readonly { unit: { id: string; name: string }; depth: number; children: readonly unknown[] }[],
): { id: string; name: string; depth: number }[] {
  return nodes.flatMap((node) => [
    { id: node.unit.id, name: node.unit.name, depth: node.depth },
    ...flatten(node.children as never),
  ]);
}
