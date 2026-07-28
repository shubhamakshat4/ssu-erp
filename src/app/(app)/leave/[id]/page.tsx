import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ActionForm } from '@/components/action-form';
import { Field, TextInput, humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getApplication, getApproverContext } from '@/modules/business/leave/api';
import { PERMISSIONS } from '@/modules/platform/access/api';

import { ErrorPanel } from '../../error-panel';
import { Disclosure, Section } from '../../section';
import { cancelLeaveAction, exerciseDiscretionAction } from '../actions';

export const dynamic = 'force-dynamic';

const iso = (value: Date): string => value.toISOString().slice(0, 10);

export default async function LeaveApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const result = await getApplication(actor.data, id);
  if (isErr(result)) {
    if (result.error.code === 'NOT_FOUND') notFound();
    return <ErrorPanel error={result.error} />;
  }

  const application = result.data;
  const canApprove = actor.data.permissions.has(PERMISSIONS.LEAVE_READ_ALL);
  const context = canApprove ? await getApproverContext(actor.data, id) : null;
  const approver = context === null || isErr(context) ? null : context.data;

  const cancellable = ['PENDING', 'APPROVED'].includes(application.status);

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <Link href="/leave" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My leave
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          {application.leaveTypeName}
          <span className="text-muted-foreground ml-2 text-lg font-normal">
            {iso(application.fromDate)} to {iso(application.toDate)}
          </span>
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {humanise(application.status)} · {application.workingDays} chargeable{' '}
          {application.workingDays === 1 ? 'day' : 'days'} of {application.totalDays} calendar
          {approver !== null && <> · {approver.applicantName}</>}
        </p>
      </div>

      <Section
        title="Day by day"
        description="What each day of the range actually cost, and to which type. This is what makes the holiday rule and the overflow plan answerable a year later."
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Day</th>
                <th className="py-2 pr-4 font-medium">Charged</th>
                <th className="py-2 font-medium">To</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {application.days.map((day) => (
                <tr key={iso(day.date)}>
                  <td className="py-2 pr-4 font-mono text-xs">{iso(day.date)}</td>
                  <td className="py-2 pr-4 text-xs">
                    {humanise(day.dayType)}
                    {day.holidayName !== null && (
                      <span className="text-muted-foreground"> — {day.holidayName}</span>
                    )}
                  </td>
                  <td className="py-2 pr-4">{day.chargedDays}</td>
                  <td className="py-2 font-mono text-xs">{day.chargedToCode ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="The application">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Detail label="Reason" value={application.reason} />
          <Detail label="Contact while away" value={application.contactDuringLeave} />
          <Detail label="Justification (ASM-11)" value={application.justification} />
          <Detail label="Handover notes" value={application.handoverNotes} />
          <Detail
            label="Emergency"
            value={application.isEmergency ? (application.emergencyReason ?? 'Yes') : null}
          />
          <Detail
            label="Discretion exercised (ASM-08)"
            value={application.authorityOverride ? (application.authorityOverrideReason ?? 'Yes') : null}
          />
          <Detail
            label="External assignment (ASM-15)"
            value={application.externalAssignment ? 'Yes — routes through the High Power Committee' : null}
          />
          <Detail label="Cancelled because" value={application.cancellationReason} />
        </dl>
      </Section>

      {approver !== null && (
        <>
          {approver.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-6 py-4 text-sm text-amber-900">
              <p className="font-medium">Worth knowing before deciding</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {approver.warnings.map((warning, index) => (
                  <li key={index}>
                    {warning.message} <span className="opacity-70">({warning.clause})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Section
            title="Who else is away"
            description="Across the same window, in the same department."
          >
            {approver.othersAwayInWindow.length === 0 ? (
              <p className="text-muted-foreground text-sm">Nobody else in the department is away then.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {approver.othersAwayInWindow.map((entry) => (
                  <li key={`${entry.affiliationId}-${iso(entry.fromDate)}`}>
                    {entry.name} — {entry.leaveTypeCode}, {iso(entry.fromDate)} to {iso(entry.toDate)}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            title="Their leave over the last twelve months"
            description="Context for the decision, not a judgement on it."
          >
            {approver.historyTwelveMonths.length === 0 ? (
              <p className="text-muted-foreground text-sm">No other leave in the last year.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {approver.historyTwelveMonths.map((entry) => (
                  <li key={entry.id}>
                    {entry.leaveTypeCode} · {iso(entry.fromDate)} to {iso(entry.toDate)} ·{' '}
                    {entry.workingDays} days · {humanise(entry.status)}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {approver.discretionAvailable && (
            <Section
              title="Exercise discretion beyond the limit"
              description="ASM-08 — without this the days beyond the type's maximum stretch are charged elsewhere. With it, all of them stay on the requested type. Either way it is recorded."
            >
              <ActionForm action={exerciseDiscretionAction} submitLabel="Exercise discretion">
                <input type="hidden" name="applicationId" value={application.id} />
                <Field label="Why" htmlFor="discretion-reason">
                  <TextInput
                    id="discretion-reason"
                    name="reason"
                    required
                    placeholder="The circumstances that justify going beyond the limit"
                  />
                </Field>
              </ActionForm>
            </Section>
          )}

          <p className="text-muted-foreground text-sm">
            {application.approvalRequestId === null ? (
              <>This application has no approval request against it.</>
            ) : (
              <>
                Approve, reject or return this from{' '}
                <Link
                  href={`/approvals/${application.approvalRequestId}`}
                  className="underline underline-offset-4"
                >
                  its approval request
                </Link>
                , where the decision is recorded against the workflow step.
              </>
            )}
          </p>
        </>
      )}

      {cancellable && (
        <Section
          title={application.status === 'PENDING' ? 'Withdraw this application' : 'Cancel this leave'}
          description={
            application.status === 'PENDING'
              ? 'It leaves your approver’s queue and the reserved days go back.'
              : 'The days are refunded to the balance and a reversal appears in the ledger beside the original debit. Nothing is deleted.'
          }
        >
          <Disclosure summary={application.status === 'PENDING' ? 'Withdraw' : 'Cancel'}>
            <ActionForm
              action={cancelLeaveAction}
              submitLabel={application.status === 'PENDING' ? 'Withdraw' : 'Cancel leave'}
            >
              <input type="hidden" name="applicationId" value={application.id} />
              <Field label="Reason" htmlFor="cancel-reason">
                <TextInput id="cancel-reason" name="reason" required placeholder="Why it is being withdrawn" />
              </Field>
            </ActionForm>
          </Disclosure>
        </Section>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={value === null ? 'text-muted-foreground' : ''}>{value ?? '—'}</dd>
    </div>
  );
}
