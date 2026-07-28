import Link from 'next/link';

import { humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import {
  calculateAccrual,
  getBalances,
  getLeaveTypes,
  getLedger,
} from '@/modules/business/leave/api';
import { getActiveAffiliationsForPerson } from '@/modules/platform/affiliation/api';

import { ErrorPanel } from '../../error-panel';
import { Section } from '../../section';

export const dynamic = 'force-dynamic';

const iso = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * My balance.
 *
 * A card per leave type, and for the accrual types a projection to year end.
 * The projection is the part that answers the question people actually have —
 * "will I have enough by December" — and it is arrived at by asking the same
 * `calculateAccrual` the job uses, so it cannot drift from what will really
 * happen.
 */
export default async function BalancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (actor.data.personId === null) {
    return (
      <ErrorPanel error={{ code: 'NOT_FOUND', message: 'This account is not linked to a person.' }} />
    );
  }

  const affiliations = await getActiveAffiliationsForPerson(actor.data, actor.data.personId);
  if (isErr(affiliations)) return <ErrorPanel error={affiliations.error} />;

  const affiliation = affiliations.data[0];
  if (affiliation === undefined) {
    return <ErrorPanel error={{ code: 'NOT_FOUND', message: 'You have no active employment.' }} />;
  }

  const now = new Date();
  const year = Number(
    typeof params.year === 'string' && params.year !== '' ? params.year : now.getUTCFullYear(),
  );
  const selectedType = typeof params.type === 'string' && params.type !== '' ? params.type : undefined;

  const [balances, typesResult, ledger] = await Promise.all([
    getBalances(actor.data, affiliation.id, year),
    getLeaveTypes(actor.data, { includeInactive: true }),
    getLedger(actor.data, affiliation.id, { year }),
  ]);
  if (isErr(balances)) return <ErrorPanel error={balances.error} />;
  if (isErr(typesResult)) return <ErrorPanel error={typesResult.error} />;

  const typeById = new Map(typesResult.data.map((type) => [type.id, type]));
  const entries = isErr(ledger) ? [] : ledger.data;

  // Months left in the year, for the projection. A month of twenty-six working
  // days is the seeded six-day week less the alternate Saturdays (ASM-02) —
  // close enough for a projection, and the job itself uses the real calendar.
  const monthsRemaining = year === now.getUTCFullYear() ? 11 - now.getUTCMonth() : year > now.getUTCFullYear() ? 12 : 0;
  const TYPICAL_WORKING_DAYS = 26;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">My balance</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Every figure here is a sum of the ledger below it. The ledger is the truth; the cards are a
            convenience.
          </p>
        </div>
        <form method="get" className="flex items-end gap-2">
          <label className="space-y-1.5">
            <span className="text-sm font-medium">Year</span>
            <input
              name="year"
              type="number"
              defaultValue={year}
              className="border-input bg-background h-9 w-28 rounded-md border px-3 text-sm"
            />
          </label>
          <button
            type="submit"
            className="border-input hover:bg-muted h-9 rounded-md border px-3 text-sm font-medium"
          >
            Show
          </button>
        </form>
      </div>

      {balances.data.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          <p className="font-medium">Nothing has been credited for {year} yet.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {balances.data.map((balance) => {
            const type = typeById.get(balance.leaveTypeId);
            const accrual =
              type === undefined || type.creditMethod !== 'MONTHLY_ACCRUAL'
                ? null
                : calculateAccrual(type, affiliation.cadre, TYPICAL_WORKING_DAYS);
            const projected =
              accrual === null || accrual.days <= 0
                ? null
                : Math.round((balance.closingBalance + accrual.days * monthsRemaining) * 10) / 10;

            return (
              <div key={balance.leaveTypeId} className="border-border space-y-3 rounded-lg border p-5">
                <div>
                  <p className="text-muted-foreground font-mono text-xs">{balance.leaveTypeCode}</p>
                  <p className="text-sm font-medium">{balance.leaveTypeName}</p>
                </div>

                <p className="text-3xl font-semibold tracking-tight">{balance.available}</p>
                <p className="text-muted-foreground text-xs">
                  available
                  {balance.reserved > 0 && <> · {balance.reserved} held by a pending application</>}
                </p>

                <dl className="text-muted-foreground space-y-1 text-xs">
                  <div className="flex justify-between">
                    <dt>Opening</dt>
                    <dd>{balance.openingBalance}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>Credited</dt>
                    <dd>{balance.credited}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>Taken</dt>
                    <dd>{balance.availed}</dd>
                  </div>
                  {balance.lapsed > 0 && (
                    <div className="flex justify-between">
                      <dt>Lapsed</dt>
                      <dd>{balance.lapsed}</dd>
                    </div>
                  )}
                  {balance.adjusted !== 0 && (
                    <div className="flex justify-between">
                      <dt>Adjusted</dt>
                      <dd>{balance.adjusted}</dd>
                    </div>
                  )}
                </dl>

                {projected !== null && monthsRemaining > 0 && (
                  <p className="rounded-md bg-blue-50 px-3 py-2 text-xs text-blue-900">
                    Accruing about {accrual?.days} a month — roughly {projected} by 31 December if you take
                    none of it.
                    {type?.maxAccumulation !== null &&
                      type !== undefined &&
                      projected > (type.maxAccumulation ?? Infinity) && (
                        <> The {type.maxAccumulation}-day cap will stop it before then.</>
                      )}
                  </p>
                )}

                <Link
                  href={`/leave/balance?year=${String(year)}&type=${balance.leaveTypeId}`}
                  className="block text-xs underline-offset-4 hover:underline"
                >
                  See every transaction
                </Link>
              </div>
            );
          })}
        </div>
      )}

      <Section
        title={selectedType === undefined ? 'Ledger' : `Ledger — ${typeById.get(selectedType)?.name ?? ''}`}
        description="Append only. Every credit, debit, lapse and correction, with the running balance after it."
      >
        {entries.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing recorded for {year}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="py-2 pr-4 font-medium">Date</th>
                  <th className="py-2 pr-4 font-medium">Type</th>
                  <th className="py-2 pr-4 font-medium">Transaction</th>
                  <th className="py-2 pr-4 font-medium">Days</th>
                  <th className="py-2 pr-4 font-medium">Balance after</th>
                  <th className="py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {entries
                  .filter((entry) => selectedType === undefined || entry.leaveTypeId === selectedType)
                  .map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 pr-4 font-mono text-xs">{iso(entry.transactionDate)}</td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {typeById.get(entry.leaveTypeId)?.code ?? '—'}
                      </td>
                      <td className="py-2 pr-4 text-xs">
                        {humanise(entry.transactionType)}
                        {entry.transactionType === 'CAP_WITHHELD' && (
                          <span className="text-muted-foreground"> (not credited)</span>
                        )}
                      </td>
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
    </div>
  );
}
