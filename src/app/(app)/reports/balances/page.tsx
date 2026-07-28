import Link from 'next/link';

import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getBalanceReport, getLeaveTypes } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import type { Cadre } from '@/modules/platform/affiliation/api';
import { getOrgTree } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { ReportFilters, text, type UnitOption } from '../filters';

export const dynamic = 'force-dynamic';

/**
 * Leave balance report.
 *
 * One row per employee, one column per leave type. The columns come from the
 * configuration rather than from a list here, so a sixteenth leave type added
 * next year appears in the report without anybody editing it.
 */
export default async function BalanceReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.LEAVE_BALANCE_READ)) {
    return <ErrorPanel error={{ code: 'PERMISSION_DENIED', message: 'You do not hold balance access.' }} />;
  }

  const year = Number(text(params, 'year') ?? new Date().getUTCFullYear());
  const orgUnitId = text(params, 'orgUnitId');
  const cadre = text(params, 'cadre');
  const leaveTypeCode = text(params, 'leaveTypeCode');

  const [report, typesResult, tree] = await Promise.all([
    getBalanceReport(actor.data, {
      year,
      ...(orgUnitId === undefined ? {} : { orgUnitIds: [orgUnitId] }),
      ...(cadre === undefined ? {} : { cadre: cadre as Cadre }),
      ...(leaveTypeCode === undefined ? {} : { leaveTypeCode }),
    }),
    getLeaveTypes(actor.data, {}),
    getOrgTree(actor.data),
  ]);
  if (isErr(report)) return <ErrorPanel error={report.error} />;

  const units: UnitOption[] = isErr(tree)
    ? []
    : flatten(tree.data).map((unit) => ({ id: unit.id, label: `${'— '.repeat(unit.depth)}${unit.name}` }));

  // Columns from the configuration, narrowed to what the filter asked for.
  const columns = isErr(typesResult)
    ? []
    : typesResult.data
        .filter((type) => leaveTypeCode === undefined || type.code === leaveTypeCode)
        .filter((type) => type.deductsFromBalance)
        .map((type) => type.code);

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value !== '') query.set(key, value);
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/reports" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
            ← Reports
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">Leave balance report</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {report.data.length} {report.data.length === 1 ? 'employee' : 'employees'} · {year} · available is the
            closing balance less what pending applications are holding.
          </p>
        </div>
        <Button asChild variant="secondary">
          <a href={`/api/reports/balances?${query.toString()}`}>Export CSV</a>
        </Button>
      </div>

      <ReportFilters
        action="/reports/balances"
        units={units}
        selectedUnit={orgUnitId}
        cadre={cadre}
        extra={
          <label className="space-y-1.5">
            <span className="text-sm font-medium">Year</span>
            <input
              name="year"
              type="number"
              defaultValue={year}
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            />
          </label>
        }
      />

      {report.data.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          Nobody matches those filters.
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium">Cadre</th>
                {columns.map((code) => (
                  <th key={code} className="px-4 py-3 text-right font-medium">
                    {code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {report.data.map((row) => (
                <tr key={row.subject.affiliationId} className="hover:bg-muted/30">
                  <td className="px-4 py-3">
                    {row.subject.name}
                    <span className="text-muted-foreground block text-xs">
                      {row.subject.employeeNumber ?? '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs">{humanise(row.subject.cadre)}</td>
                  {columns.map((code) => {
                    const balance = row.balances.find((entry) => entry.leaveTypeCode === code);
                    return (
                      <td key={code} className="px-4 py-3 text-right">
                        {balance === undefined ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <>
                            {balance.available}
                            <span className="text-muted-foreground block text-xs">
                              of {balance.entitled} · {balance.availed} taken
                            </span>
                          </>
                        )}
                      </td>
                    );
                  })}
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
