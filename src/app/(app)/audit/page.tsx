import { humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getUserAccounts } from '@/modules/platform/access/api';
import { searchAuditLog, type AuditEntryView } from '@/modules/platform/audit/api';

import { ErrorPanel } from '../error-panel';
import { Section } from '../section';

export const dynamic = 'force-dynamic';

const ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'APPROVE', 'REJECT', 'VIEW_SENSITIVE', 'EXPORT', 'LOGIN'] as const;

function text(params: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Renders `{ field: { old, new } }` as one readable line per field. */
function Changes({ entry }: { entry: AuditEntryView }) {
  if (entry.changedFields === null || Object.keys(entry.changedFields).length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <ul className="space-y-0.5">
      {Object.entries(entry.changedFields).map(([field, change]) => (
        <li key={field} className="text-xs">
          <span className="font-medium">{field}</span>{' '}
          <span className="text-muted-foreground">
            {format(change.old)} → {format(change.new)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function format(value: unknown): string {
  if (value === null || value === undefined) return '(none)';
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 60)}…` : value;
  return JSON.stringify(value);
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const entityType = text(params, 'entityType');
  const entityId = text(params, 'entityId');
  const actorUserId = text(params, 'actorUserId');
  const action = text(params, 'action');
  const from = text(params, 'from');
  const to = text(params, 'to');
  const page = Number(text(params, 'page') ?? '1');

  const [entries, users] = await Promise.all([
    searchAuditLog(actor.data, {
      ...(entityType !== undefined ? { entityType } : {}),
      ...(entityId !== undefined ? { entityId } : {}),
      ...(actorUserId !== undefined ? { actorUserId } : {}),
      ...(action !== undefined ? { action: action as (typeof ACTIONS)[number] } : {}),
      ...(from !== undefined ? { from: new Date(`${from}T00:00:00.000Z`) } : {}),
      ...(to !== undefined ? { to: new Date(`${to}T23:59:59.999Z`) } : {}),
      page: Number.isFinite(page) ? page : 1,
      pageSize: 50,
    }),
    getUserAccounts(actor.data),
  ]);

  if (isErr(entries)) return <ErrorPanel error={entries.error} />;

  const usernameById = new Map(isErr(users) ? [] : users.data.map((row) => [row.id, row.username] as const));
  const isTimeline = entityId !== undefined;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Append only. Every mutation, every unmask and every export, with what changed and who did it. Filter by
          entity id to trace one record end to end.
        </p>
      </div>

      <form method="get" className="border-border grid gap-4 rounded-lg border p-4 md:grid-cols-6">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Entity type</span>
          <input
            name="entityType"
            defaultValue={entityType ?? ''}
            placeholder="person, affiliation…"
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
        <label className="space-y-1.5 md:col-span-2">
          <span className="text-sm font-medium">Entity id</span>
          <input
            name="entityId"
            defaultValue={entityId ?? ''}
            placeholder="Trace one record"
            className="border-input bg-background h-9 w-full rounded-md border px-3 font-mono text-xs"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Action</span>
          <select
            name="action"
            defaultValue={action ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {ACTIONS.map((value) => (
              <option key={value} value={value}>
                {humanise(value)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">From</span>
          <input
            type="date"
            name="from"
            defaultValue={from ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">To</span>
          <input
            type="date"
            name="to"
            defaultValue={to ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>
        <div className="flex items-end gap-2 md:col-span-6">
          <button
            type="submit"
            className="border-input bg-secondary text-secondary-foreground h-9 rounded-md border px-4 text-sm"
          >
            Apply
          </button>
          <a href="/audit" className="text-muted-foreground h-9 px-2 text-sm leading-9 hover:underline">
            Clear
          </a>
        </div>
      </form>

      <Section
        title={isTimeline ? 'Timeline for this record' : 'Recent activity'}
        description={
          isTimeline
            ? 'Oldest first, so the record reads as a story.'
            : 'Newest first. Narrow by entity id to see one record’s whole history.'
        }
      >
        {entries.data.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing matches those filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Who</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Entity</th>
                  <th className="px-3 py-2 font-medium">What changed</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {(isTimeline ? [...entries.data.data].reverse() : entries.data.data).map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-xs">
                      {entry.occurredAt.toISOString().slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {entry.actorUserId === null ? (
                        <span className="text-muted-foreground italic">system</span>
                      ) : (
                        (usernameById.get(entry.actorUserId) ?? entry.actorUserId.slice(0, 8))
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          entry.action === 'VIEW_SENSITIVE' || entry.action === 'EXPORT'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-secondary text-secondary-foreground'
                        }`}
                      >
                        {humanise(entry.action)}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-medium">{entry.entityType}</span>
                      <br />
                      <a
                        href={`/audit?entityId=${entry.entityId}`}
                        className="text-muted-foreground font-mono text-xs underline-offset-2 hover:underline"
                      >
                        {entry.entityId.slice(0, 8)}…
                      </a>
                    </td>
                    <td className="px-3 py-2">
                      <Changes entry={entry} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-muted-foreground mt-3 text-xs">
          {entries.data.data.length} of {entries.data.meta.total} entries.
        </p>
      </Section>
    </div>
  );
}
