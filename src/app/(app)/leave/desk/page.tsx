import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { Field, Select, TextInput, humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  LEAVE_APPLICATION_STATUSES,
  getBalances,
  getLeaveTypes,
  getLedger,
  searchLeave,
} from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { searchAffiliations } from '@/modules/platform/affiliation/api';
import { getPersonSummaries } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';
import { adjustBalanceAction } from '../actions';

export const dynamic = 'force-dynamic';

const iso = (value: Date): string => value.toISOString().slice(0, 10);
const text = (params: Record<string, string | string[] | undefined>, key: string): string | undefined => {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/**
 * The HR leave desk.
 *
 * Everything HR needs that an employee does not: every application, the ledger
 * behind a balance, and the manual adjustment that fixes what the rules could
 * not anticipate. The adjustment's reason is mandatory, and it lands in the
 * audit log as well as the ledger — a correction nobody can explain is worse
 * than the error it corrected.
 */
export default async function LeaveDeskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (!actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL)) {
    return (
      <ErrorPanel
        error={{ code: 'PERMISSION_DENIED', message: 'The leave desk is for HR and approvers.' }}
      />
    );
  }

  const year = Number(text(params, 'year') ?? new Date().getUTCFullYear());
  const affiliationId = text(params, 'affiliationId');
  const status = text(params, 'status');

  const [applications, typesResult, people] = await Promise.all([
    searchLeave(actor.data, {
      ...(affiliationId === undefined ? {} : { affiliationId }),
      ...(status === undefined ? {} : { status: status as never }),
      pageSize: 200,
    }),
    getLeaveTypes(actor.data, { includeInactive: true }),
    searchAffiliations(actor.data, { pageSize: 300 }),
  ]);
  if (isErr(applications)) return <ErrorPanel error={applications.error} />;
  if (isErr(typesResult)) return <ErrorPanel error={typesResult.error} />;

  const affiliations = isErr(people) ? [] : people.data.data;
  const names = await getPersonSummaries(
    actor.data,
    affiliations.map((row) => row.personId),
  );
  const nameByPerson = isErr(names)
    ? new Map<string, string>()
    : new Map(names.data.map((person) => [person.id, person.displayName]));
  const labelByAffiliation = new Map(
    affiliations.map((row) => [row.id, nameByPerson.get(row.personId) ?? row.employeeNumber ?? row.id]),
  );

  const balances = affiliationId === undefined ? null : await getBalances(actor.data, affiliationId, year);
  const ledger = affiliationId === undefined ? null : await getLedger(actor.data, affiliationId, { year });

  const canAdjust = actor.data.permissions.has(PERMISSIONS.LEAVE_BALANCE_ADJUST);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Leave desk</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Every application, the ledger behind any balance, and the adjustment that fixes what the rules
            could not anticipate.
          </p>
        </div>
        <Button asChild variant="secondary">
          <Link href="/leave/apply">Apply on behalf</Link>
        </Button>
      </div>

      <form method="get" className="border-border grid gap-4 rounded-lg border p-4 md:grid-cols-4">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Employee</span>
          <select
            name="affiliationId"
            defaultValue={affiliationId ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Everyone</option>
            {affiliations.map((row) => (
              <option key={row.id} value={row.id}>
                {labelByAffiliation.get(row.id)}
              </option>
            ))}
          </select>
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
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Year</span>
          <input
            name="year"
            type="number"
            defaultValue={year}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit" variant="secondary">
            Apply
          </Button>
          <Button asChild variant="ghost">
            <Link href="/leave/desk">Clear</Link>
          </Button>
        </div>
      </form>

      <div className="border-border overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
            <tr>
              <th className="px-4 py-3 font-medium">Employee</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">Dates</th>
              <th className="px-4 py-3 font-medium">Days</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {applications.data.map((application) => (
              <tr key={application.id} className="hover:bg-muted/30">
                <td className="px-4 py-3">{labelByAffiliation.get(application.affiliationId) ?? '—'}</td>
                <td className="px-4 py-3 font-mono text-xs">{application.leaveTypeCode}</td>
                <td className="px-4 py-3 font-mono text-xs">
                  {iso(application.fromDate)} → {iso(application.toDate)}
                </td>
                <td className="px-4 py-3">{application.workingDays}</td>
                <td className="px-4 py-3 text-xs">{humanise(application.status)}</td>
                <td className="px-4 py-3 text-right">
                  <Link href={`/leave/${application.id}`} className="text-sm underline-offset-4 hover:underline">
                    Open
                  </Link>
                </td>
              </tr>
            ))}
            {applications.data.length === 0 && (
              <tr>
                <td colSpan={6} className="text-muted-foreground px-4 py-8 text-center text-sm">
                  Nothing matches those filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {affiliationId !== undefined && balances !== null && !isErr(balances) && (
        <Section title={`Balances for ${year}`} description="A materialised view of the ledger below, never authoritative.">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="py-2 pr-4 font-medium">Type</th>
                  <th className="py-2 pr-4 font-medium">Opening</th>
                  <th className="py-2 pr-4 font-medium">Credited</th>
                  <th className="py-2 pr-4 font-medium">Availed</th>
                  <th className="py-2 pr-4 font-medium">Lapsed</th>
                  <th className="py-2 pr-4 font-medium">Reserved</th>
                  <th className="py-2 pr-4 font-medium">Closing</th>
                  <th className="py-2 font-medium">Available</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {balances.data.map((balance) => (
                  <tr key={balance.leaveTypeId}>
                    <td className="py-2 pr-4 font-mono text-xs">{balance.leaveTypeCode}</td>
                    <td className="py-2 pr-4">{balance.openingBalance}</td>
                    <td className="py-2 pr-4">{balance.credited}</td>
                    <td className="py-2 pr-4">{balance.availed}</td>
                    <td className="py-2 pr-4">{balance.lapsed}</td>
                    <td className="py-2 pr-4">{balance.reserved}</td>
                    <td className="py-2 pr-4 font-medium">{balance.closingBalance}</td>
                    <td className="py-2 font-medium">{balance.available}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {affiliationId !== undefined && ledger !== null && !isErr(ledger) && (
        <Section
          title="Ledger"
          description="Append only. A cancelled leave shows its debit and its reversal, never the absence of one."
        >
          {ledger.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">Nothing recorded for this year.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-muted-foreground text-left text-xs uppercase">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Date</th>
                    <th className="py-2 pr-4 font-medium">Transaction</th>
                    <th className="py-2 pr-4 font-medium">Days</th>
                    <th className="py-2 pr-4 font-medium">Balance after</th>
                    <th className="py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {ledger.data.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 pr-4 font-mono text-xs">{iso(entry.transactionDate)}</td>
                      <td className="py-2 pr-4 text-xs">{humanise(entry.transactionType)}</td>
                      <td className={`py-2 pr-4 ${entry.days < 0 ? 'text-destructive' : ''}`}>
                        {entry.days > 0 ? `+${String(entry.days)}` : entry.days}
                      </td>
                      <td className="py-2 pr-4 font-medium">{entry.balanceAfter}</td>
                      <td className="text-muted-foreground py-2 text-xs">{entry.reason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {canAdjust && (
        <Section
          title="Adjust a balance"
          description="For what the rules could not anticipate. The reason is not optional: it goes to the ledger and the audit log, and somebody will ask about it."
        >
          <ActionForm action={adjustBalanceAction} submitLabel="Record adjustment">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Employee" htmlFor="adjust-affiliation">
                <Select id="adjust-affiliation" name="affiliationId" defaultValue={affiliationId ?? ''} required>
                  <option value="">Choose</option>
                  {affiliations.map((row) => (
                    <option key={row.id} value={row.id}>
                      {labelByAffiliation.get(row.id)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Leave type" htmlFor="adjust-type">
                <Select id="adjust-type" name="leaveTypeId" required>
                  {typesResult.data.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.code} — {type.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Year" htmlFor="adjust-year">
                <TextInput id="adjust-year" name="year" type="number" defaultValue={year} required />
              </Field>
              <Field label="Days" htmlFor="adjust-days" hint="Negative to take days away.">
                <TextInput id="adjust-days" name="days" type="number" step="0.5" required />
              </Field>
            </div>
            <Field label="Reason" htmlFor="adjust-reason">
              <TextInput
                id="adjust-reason"
                name="reason"
                required
                placeholder="What is being corrected, and on whose authority"
              />
            </Field>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}
