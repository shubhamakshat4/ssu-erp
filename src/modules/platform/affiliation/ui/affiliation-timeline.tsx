import { humanise } from '@/components/field';
import type {
  AffiliationView,
  AssignmentView,
  EmploymentStatusView,
} from '@/modules/platform/affiliation/api';

export function isoDay(date: Date | null): string {
  return date === null ? 'present' : date.toISOString().slice(0, 10);
}

function Chip({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'live' | 'closed' }) {
  const classes =
    tone === 'live'
      ? 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200'
      : tone === 'closed'
        ? 'bg-muted text-muted-foreground'
        : 'bg-secondary text-secondary-foreground';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${classes}`}>{children}</span>;
}

/**
 * The affiliations a person has held, most recent first.
 *
 * A closed affiliation is shown, not hidden. After a contract-to-regular
 * conversion this list is what makes "one person, two category periods" visible
 * rather than something you have to take on trust.
 */
export function AffiliationTimeline({ affiliations }: { affiliations: readonly AffiliationView[] }) {
  if (affiliations.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No affiliations recorded. This person has no relationship with the university yet.
      </p>
    );
  }

  return (
    <ol className="space-y-3">
      {affiliations.map((affiliation) => {
        const live = affiliation.status !== 'SEPARATED';
        return (
          <li key={affiliation.id} className="border-border rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{humanise(affiliation.employmentCategory)}</span>
              <Chip>{humanise(affiliation.cadre)}</Chip>
              <Chip>{humanise(affiliation.type)}</Chip>
              <Chip tone={live ? 'live' : 'closed'}>{humanise(affiliation.status)}</Chip>
              {affiliation.isPrimary && <Chip tone="live">Primary</Chip>}
            </div>
            <dl className="text-muted-foreground mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
              <div>
                <dt className="inline font-medium">Period: </dt>
                <dd className="inline">
                  {isoDay(affiliation.startDate)} → {isoDay(affiliation.endDate)}
                </dd>
              </div>
              <div>
                <dt className="inline font-medium">Employee number: </dt>
                <dd className="inline font-mono text-xs">{affiliation.employeeNumber ?? '—'}</dd>
              </div>
              <div>
                <dt className="inline font-medium">Id: </dt>
                <dd className="inline font-mono text-xs">{affiliation.id}</dd>
              </div>
            </dl>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Assignment history for one affiliation.
 *
 * Every transfer, promotion and additional charge appears as its own row with
 * its own period. A closed `effective_to` on the previous row is the evidence
 * that the transfer preserved history rather than overwriting it.
 */
export function AssignmentHistory({ assignments }: { assignments: readonly AssignmentView[] }) {
  if (assignments.length === 0) {
    return <p className="text-muted-foreground text-sm">No assignments recorded.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-muted-foreground text-left text-xs uppercase">
          <tr>
            <th className="py-2 pr-4 font-medium">Period</th>
            <th className="py-2 pr-4 font-medium">Type</th>
            <th className="py-2 pr-4 font-medium">Reason</th>
            <th className="py-2 pr-4 font-medium">Org unit</th>
            <th className="py-2 pr-4 font-medium">Designation</th>
            <th className="py-2 font-medium">Reports to</th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {assignments.map((assignment) => (
            <tr key={assignment.id} className={assignment.effectiveTo === null ? '' : 'text-muted-foreground'}>
              <td className="py-2 pr-4 whitespace-nowrap">
                {isoDay(assignment.effectiveFrom)} → {isoDay(assignment.effectiveTo)}
              </td>
              <td className="py-2 pr-4">{humanise(assignment.assignmentType)}</td>
              <td className="py-2 pr-4">{humanise(assignment.changeReason)}</td>
              <td className="py-2 pr-4 font-mono text-xs">{assignment.orgUnitId ?? '—'}</td>
              <td className="py-2 pr-4 font-mono text-xs">{assignment.designationId ?? '—'}</td>
              <td className="py-2 font-mono text-xs">{assignment.reportsToAffiliationId ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Employment status history. This is what leave eligibility resolves against. */
export function StatusHistory({ history }: { history: readonly EmploymentStatusView[] }) {
  if (history.length === 0) {
    return <p className="text-muted-foreground text-sm">No employment status recorded.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-muted-foreground text-left text-xs uppercase">
          <tr>
            <th className="py-2 pr-4 font-medium">Period</th>
            <th className="py-2 pr-4 font-medium">Status</th>
            <th className="py-2 font-medium">Remarks</th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {history.map((period) => (
            <tr key={period.id} className={period.effectiveTo === null ? '' : 'text-muted-foreground'}>
              <td className="py-2 pr-4 whitespace-nowrap">
                {isoDay(period.effectiveFrom)} → {isoDay(period.effectiveTo)}
              </td>
              <td className="py-2 pr-4 font-medium">{humanise(period.status)}</td>
              <td className="py-2">{period.remarks ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
