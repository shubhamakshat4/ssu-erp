/**
 * The balance report as CSV.
 *
 * A route handler because it returns a file (CLAUDE.md §5), and audited on the
 * way out because an export is the moment data leaves the system. "Every export
 * is audited" is a one-line requirement in the PRD and the only place it can be
 * honoured is here, where the export happens.
 */
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { toCsv } from '@/modules/business/employee/api';
import { getBalanceReport, getLeaveTypes } from '@/modules/business/leave/api';
import type { Cadre } from '@/modules/platform/affiliation/api';
import { recordAudit } from '@/modules/platform/audit/api';

export async function GET(request: Request): Promise<Response> {
  const actor = await getCurrentActor();
  if (isErr(actor)) return new Response(actor.error.message, { status: 401 });

  const params = new URL(request.url).searchParams;
  const year = Number(params.get('year') ?? new Date().getUTCFullYear());
  const orgUnitId = params.get('orgUnitId');
  const cadre = params.get('cadre');
  const leaveTypeCode = params.get('leaveTypeCode');

  const report = await getBalanceReport(actor.data, {
    year,
    ...(orgUnitId === null || orgUnitId === '' ? {} : { orgUnitIds: [orgUnitId] }),
    ...(cadre === null || cadre === '' ? {} : { cadre: cadre as Cadre }),
    ...(leaveTypeCode === null || leaveTypeCode === '' ? {} : { leaveTypeCode }),
  });
  if (isErr(report)) {
    return new Response(report.error.message, { status: report.error.code === 'PERMISSION_DENIED' ? 403 : 500 });
  }

  const types = await getLeaveTypes(actor.data, {});
  const columns = isErr(types)
    ? []
    : types.data
        .filter((type) => type.deductsFromBalance)
        .filter((type) => leaveTypeCode === null || leaveTypeCode === '' || type.code === leaveTypeCode)
        .map((type) => type.code);

  const headers = [
    'Employee number',
    'Name',
    'Cadre',
    'Category',
    ...columns.flatMap((code) => [`${code} entitled`, `${code} availed`, `${code} available`]),
  ];

  const rows = report.data.map((row) => [
    row.subject.employeeNumber ?? '',
    row.subject.name,
    row.subject.cadre,
    row.subject.employmentCategory,
    ...columns.flatMap((code) => {
      const balance = row.balances.find((entry) => entry.leaveTypeCode === code);
      return balance === undefined
        ? ['', '', '']
        : [String(balance.entitled), String(balance.availed), String(balance.available)];
    }),
  ]);

  // Recorded against the report rather than a row: what left the building is
  // the whole file, and the filters are what say which part of the university
  // it covered.
  await recordAudit(actor.data, [
    {
      entityType: 'report.leave_balance',
      entityId: `${String(year)}:${orgUnitId ?? 'all'}`,
      action: 'EXPORT',
      changedFields: {
        rows: { old: null, new: rows.length },
        year: { old: null, new: year },
        orgUnit: { old: null, new: orgUnitId ?? 'everything in scope' },
        cadre: { old: null, new: cadre ?? 'both' },
      },
    },
  ]);

  return new Response(toCsv(headers, rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="leave-balances-${String(year)}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
