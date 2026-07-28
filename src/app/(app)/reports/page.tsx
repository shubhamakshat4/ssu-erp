import Link from 'next/link';

import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';

import { ErrorPanel } from '../error-panel';

export const dynamic = 'force-dynamic';

const REPORTS = [
  {
    href: '/reports/balances',
    title: 'Leave balance report',
    description:
      'Entitlement, availed and available by employee, with filters for department, cadre and leave type. Exportable.',
    permission: PERMISSIONS.LEAVE_BALANCE_READ,
  },
  {
    href: '/reports/register',
    title: 'Leave register',
    description: 'Every application touching a period, whatever its status. The record HR is asked for.',
    permission: PERMISSIONS.LEAVE_READ_ALL,
  },
  {
    href: '/reports/approvals',
    title: 'Pending approvals',
    description: 'By approver, with ageing. Shows who is holding up what, before anybody has to ask.',
    permission: PERMISSIONS.APPROVAL_READ,
  },
  {
    href: '/reports/trends',
    title: 'Leave trend',
    description: 'Monthly availment by type. Where the year’s absence actually falls.',
    permission: PERMISSIONS.LEAVE_READ_ALL,
  },
] as const;

/**
 * The reports index.
 *
 * Every one of them is scoped: a Head of Department opening the balance report
 * sees their department and its descendants, and the totals are computed over
 * that set rather than filtered afterwards. A departmental figure that quietly
 * included the whole university would be a disclosure even with no row shown.
 */
export default async function ReportsPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const visible = REPORTS.filter((report) => actor.data.permissions.has(report.permission));

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Everything here shows only the people you may see, and every export is recorded in the audit log.
        </p>
      </div>

      {visible.length === 0 ? (
        <p className="text-muted-foreground text-sm">No reports are available to your role.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {visible.map((report) => (
            <li key={report.href} className="border-border hover:bg-muted/30 rounded-lg border p-6 transition">
              <Link href={report.href} className="block">
                <p className="font-medium">{report.title}</p>
                <p className="text-muted-foreground mt-1 text-sm">{report.description}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
