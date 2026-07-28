import Link from 'next/link';

import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getLeaveTrend } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import type { Cadre } from '@/modules/platform/affiliation/api';
import { getOrgTree } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';
import { ReportFilters, text, type UnitOption } from '../filters';

import { TrendChart } from './trend-chart';

export const dynamic = 'force-dynamic';

/**
 * Where the year's absence actually falls.
 *
 * Twelve months of charged days, stacked by the type they were charged to —
 * which is read from the per-day rows, so a five-day leave straddling a month
 * boundary is counted in both months and days that overflowed to loss of pay
 * are counted as loss of pay.
 *
 * The table below the chart is required rather than optional: three of the
 * light-mode series colours sit under 3:1 against the surface, and the rule is
 * that a contrast warning obliges visible relief. It is also simply what
 * somebody does with a chart — checks a number.
 */
export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'Trends are for HR and approvers.' }} />;
  }

  const today = new Date();
  const months = Number(text(params, 'months') ?? 12);
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (months - 1), 1));
  const to = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0));
  const orgUnitId = text(params, 'orgUnitId');
  const cadre = text(params, 'cadre');

  const [trend, tree] = await Promise.all([
    getLeaveTrend(actor.data, {
      from,
      to,
      ...(orgUnitId === undefined ? {} : { orgUnitIds: [orgUnitId] }),
      ...(cadre === undefined ? {} : { cadre: cadre as Cadre }),
    }),
    getOrgTree(actor.data),
  ]);
  if (isErr(trend)) return <ErrorPanel error={trend.error} />;

  const units: UnitOption[] = isErr(tree)
    ? []
    : flatten(tree.data).map((unit) => ({ id: unit.id, label: `${'— '.repeat(unit.depth)}${unit.name}` }));

  const codes = [...new Set(trend.data.flatMap((point) => Object.keys(point.byType)))].sort();
  const total = trend.data.reduce((sum, point) => sum + point.total, 0);

  return (
    <div className="space-y-8">
      <div>
        <Link href="/reports" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Reports
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Leave trend</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {Math.round(total * 10) / 10} chargeable days across {months} months
        </p>
      </div>

      <ReportFilters
        action="/reports/trends"
        units={units}
        selectedUnit={orgUnitId}
        cadre={cadre}
        extra={
          <label className="space-y-1.5">
            <span className="text-sm font-medium">Months</span>
            <select
              name="months"
              defaultValue={String(months)}
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            >
              {[6, 12, 18, 24].map((value) => (
                <option key={value} value={value}>
                  Last {value}
                </option>
              ))}
            </select>
          </label>
        }
      />

      {trend.data.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          No leave was taken in that period by anybody you can see.
        </div>
      ) : (
        <>
          <Section title="Days taken, by month and type">
            <TrendChart rows={trend.data} />
          </Section>

          <Section title="The same figures" description="Every chart needs a table. This is it.">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-muted-foreground text-left text-xs uppercase">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Month</th>
                    {codes.map((code) => (
                      <th key={code} className="py-2 pr-4 text-right font-medium">
                        {code}
                      </th>
                    ))}
                    <th className="py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {trend.data.map((point) => (
                    <tr key={point.month}>
                      <td className="py-2 pr-4 font-mono text-xs">{point.month}</td>
                      {codes.map((code) => (
                        <td key={code} className="py-2 pr-4 text-right">
                          {point.byType[code] ?? <span className="text-muted-foreground">—</span>}
                        </td>
                      ))}
                      <td className="py-2 text-right font-medium">{point.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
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
