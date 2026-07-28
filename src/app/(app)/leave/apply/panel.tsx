'use client';

import type { PreviewState } from '../actions';

export type LivePreview = Extract<PreviewState, { status: 'ready' }>['preview'];

const iso = (value: Date | string): string =>
  typeof value === 'string' ? value.slice(0, 10) : new Date(value).toISOString().slice(0, 10);

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function Holidays({ holidays }: { holidays: LivePreview['excludedHolidays'] }) {
  if (holidays.length === 0) return null;
  return (
    <div>
      <p className="font-medium">Holidays excluded</p>
      <ul className="text-muted-foreground mt-1 space-y-0.5 text-xs">
        {holidays.map((holiday) => (
          <li key={iso(holiday.date)}>
            {iso(holiday.date)} — {holiday.name}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Messages({
  messages,
  tone,
}: {
  messages: LivePreview['warnings'];
  tone: 'warn' | 'block';
}) {
  if (messages.length === 0) return null;
  const className =
    tone === 'warn'
      ? 'rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-900'
      : 'border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-xs';

  return (
    <div className={className}>
      <ul className="space-y-1.5">
        {messages.map((message, index) => (
          <li key={index}>
            {message.message} <span className="opacity-70">({message.clause})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The live panel — the point of the apply screen.
 *
 * Calendar days, chargeable days, which holidays were free and by name, the
 * balance before and after, and the overflow plan in words. All of it before
 * the submit button rather than discovered on a payslip.
 */
export function Panel({ preview }: { preview: LivePreview }) {
  const clear = preview.ok && preview.problems.length === 0;

  return (
    <div className="border-border space-y-4 rounded-lg border p-4 text-sm">
      <h2 className="text-base font-semibold tracking-tight">{preview.leaveTypeName}</h2>

      <dl className="space-y-1.5">
        <Row label="Calendar days" value={String(preview.calendarDays)} />
        <Row label="Chargeable days" value={String(preview.chargeableDays)} />
        <Row label="Weekly offs excluded" value={String(preview.excludedWeeklyOffs)} />
        <Row label="Balance now" value={String(preview.balanceBefore)} />
        <Row label="Balance after" value={String(preview.balanceAfter)} />
      </dl>

      <Holidays holidays={preview.excludedHolidays} />

      <div>
        <p className="font-medium">How it will be charged</p>
        <p className="text-muted-foreground mt-1 text-xs">{preview.overflowDescription}</p>
      </div>

      <Messages messages={preview.warnings} tone="warn" />
      <Messages messages={preview.problems} tone="block" />

      {clear && <p className="text-xs text-green-700">Nothing stands in the way of this application.</p>}
    </div>
  );
}
