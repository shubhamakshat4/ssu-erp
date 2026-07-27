import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getConfigurationAudit, getLeaveTypes } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';

export const dynamic = 'force-dynamic';

const day = (value: Date): string => value.toISOString().slice(0, 16).replace('T', ' ');

export default async function LeaveConfigurationPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [types, audit] = await Promise.all([
    getLeaveTypes(actor.data, { includeInactive: true }),
    getConfigurationAudit(actor.data, { pageSize: 15 }),
  ]);
  if (isErr(types)) return <ErrorPanel error={types.error} />;

  const canManage = actor.data.permissions.has(PERMISSIONS.LEAVE_TYPE_MANAGE);
  const families = new Set(types.data.map((type) => type.familyCode ?? type.code));

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Leave configuration</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {types.data.length} leave types in {families.size} policy families. Every rule below is a row in
            the database — changing one changes what the system validates on the next application, with no
            release.
          </p>
        </div>
        <Button asChild variant="secondary">
          <Link href="/leave/configuration/matrix">Combination matrix</Link>
        </Button>
      </div>

      <div className="border-border overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
            <tr>
              <th className="px-4 py-3 font-medium">Code</th>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Entitlement</th>
              <th className="px-4 py-3 font-medium">Credit</th>
              <th className="px-4 py-3 font-medium">Holidays counted</th>
              <th className="px-4 py-3 font-medium">Max stretch</th>
              <th className="px-4 py-3 font-medium">Carry fwd</th>
              <th className="px-4 py-3 font-medium">Half day</th>
              <th className="px-4 py-3 font-medium">Falls back to</th>
              <th className="px-4 py-3 font-medium">Rules</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {types.data.map((type) => (
              <tr key={type.id} className="hover:bg-muted/30">
                <td className="px-4 py-3 font-mono text-xs">
                  {type.code}
                  {type.familyCode !== null && (
                    <span className="text-muted-foreground"> · {type.familyCode}</span>
                  )}
                </td>
                <td className="px-4 py-3 font-medium">
                  {type.name}
                  {type.status === 'INACTIVE' && (
                    <span className="text-muted-foreground text-xs"> (inactive)</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {type.entitlementDays === null
                    ? type.entitlementSource === 'UNLIMITED'
                      ? 'Unlimited'
                      : type.entitlementSource === 'COMMITTEE'
                        ? 'Committee'
                        : 'Accrued'
                    : `${String(type.entitlementDays)} days`}
                </td>
                <td className="px-4 py-3 text-xs">
                  {type.creditMethod === 'MONTHLY_ACCRUAL' && type.accrualDivisorByCadre !== null
                    ? Object.entries(type.accrualDivisorByCadre)
                        .map(([cadre, divisor]) => `1/${String(divisor)} ${cadre.charAt(0)}`)
                        .join(' · ')
                    : type.creditMethod.toLowerCase().replace(/_/g, ' ')}
                </td>
                <td className="px-4 py-3">{type.countsInterveningHolidays ? 'Yes' : 'No'}</td>
                <td className="px-4 py-3">
                  {type.maxConsecutiveDays === null ? '—' : String(type.maxConsecutiveDays)}
                  {type.allowsAuthorityOverride && (
                    <span className="text-muted-foreground text-xs"> · overridable</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {type.carryForward
                    ? type.maxAccumulation === null
                      ? 'Yes'
                      : `Yes, to ${String(type.maxAccumulation)}`
                    : 'No'}
                </td>
                <td className="px-4 py-3">{type.allowsHalfDay ? 'Yes' : 'No'}</td>
                <td className="px-4 py-3 font-mono text-xs">{type.fallbackLeaveTypeCode ?? '—'}</td>
                <td className="px-4 py-3">{type.eligibility.length}</td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/leave/configuration/${type.code}`}
                    className="text-sm underline-offset-4 hover:underline"
                  >
                    {canManage ? 'Edit' : 'View'}
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Section
        title="Configuration audit"
        description="Who changed which rule, and when. Read from the one audit log rather than a second history of its own."
      >
        {isErr(audit) ? (
          <p className="text-muted-foreground text-sm">
            Reading the audit log needs its own permission — {audit.error.message}
          </p>
        ) : audit.data.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing has been changed since the policy was seeded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="py-2 pr-4 font-medium">When</th>
                  <th className="py-2 pr-4 font-medium">What</th>
                  <th className="py-2 pr-4 font-medium">Action</th>
                  <th className="py-2 font-medium">Changed</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {audit.data.data.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 pr-4 font-mono text-xs whitespace-nowrap">{day(entry.occurredAt)}</td>
                    <td className="py-2 pr-4 text-xs">{entry.entityType.replace(/_/g, ' ')}</td>
                    <td className="py-2 pr-4 text-xs">{entry.action}</td>
                    <td className="py-2 text-xs">
                      {entry.changedFields === null
                        ? '—'
                        : Object.entries(entry.changedFields)
                            .map(
                              ([field, change]) =>
                                `${field}: ${JSON.stringify(change.old)} → ${JSON.stringify(change.new)}`,
                            )
                            .join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
