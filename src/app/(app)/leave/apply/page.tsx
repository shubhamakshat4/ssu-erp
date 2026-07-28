import Link from 'next/link';

import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { evaluateEligibility, getLeaveTypes } from '@/modules/business/leave/api';
import {
  getActiveAffiliationsForPerson,
  resolveAssignmentAsOf,
  resolveStatusAsOf,
  searchAffiliations,
} from '@/modules/platform/affiliation/api';
import { getDocuments } from '@/modules/platform/document/api';
import { getPerson, getPersonSummaries } from '@/modules/platform/identity/api';

import { ErrorPanel } from '../../error-panel';

import { ApplyForm, type Colleague, type EligibleType, type LibraryDocument } from './apply-form';

export const dynamic = 'force-dynamic';

export default async function ApplyPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  if (actor.data.personId === null) {
    return (
      <ErrorPanel
        error={{
          code: 'NOT_FOUND',
          message: 'This account is not linked to a person, so it cannot apply for leave.',
        }}
      />
    );
  }

  const affiliations = await getActiveAffiliationsForPerson(actor.data, actor.data.personId);
  if (isErr(affiliations)) return <ErrorPanel error={affiliations.error} />;

  const affiliation = affiliations.data[0];
  if (affiliation === undefined) {
    return (
      <ErrorPanel
        error={{ code: 'NOT_FOUND', message: 'You have no active employment to apply for leave against.' }}
      />
    );
  }

  const today = new Date();
  const [typesResult, personResult, statusResult, assignment] = await Promise.all([
    getLeaveTypes(actor.data, {}),
    getPerson(actor.data, actor.data.personId),
    resolveStatusAsOf(actor.data, affiliation.id, today),
    resolveAssignmentAsOf(actor.data, affiliation.id, today),
  ]);
  if (isErr(typesResult)) return <ErrorPanel error={typesResult.error} />;
  if (isErr(personResult)) return <ErrorPanel error={personResult.error} />;
  if (isErr(statusResult)) return <ErrorPanel error={statusResult.error} />;

  // The dropdown shows only what they may actually take today — which is the
  // whole of rule 1, arrived at without the screen knowing a single leave rule.
  const verdicts = evaluateEligibility(
    typesResult.data,
    {
      cadre: affiliation.cadre,
      employmentCategory: affiliation.employmentCategory,
      employmentStatus: statusResult.data.status,
      gender: personResult.data.gender ?? null,
      dateOfJoining: affiliation.startDate,
    },
    today,
  );
  const eligibleCodes = new Map(verdicts.filter((verdict) => verdict.eligible).map((v) => [v.code, v]));
  const refused = verdicts.filter((verdict) => !verdict.eligible);

  const types: EligibleType[] = typesResult.data
    .filter((type) => eligibleCodes.has(type.code))
    .map((type) => ({
      code: type.code,
      name: type.name,
      allowsHalfDay: type.allowsHalfDay,
      requiresDocument: type.requiresDocument,
      documentRequiredAfterDays: type.documentRequiredAfterDays,
      requiresReliever: type.requiresReliever,
      requiresBond: type.requiresBond,
      allowsBackdated: type.allowsBackdated,
      minAdvanceNoticeDays: type.minAdvanceNoticeDays,
      countsInterveningHolidays: type.countsInterveningHolidays,
      requiresJustification: eligibleCodes.get(type.code)?.requiresJustification ?? false,
    }));

  // What the applicant already has on file, so a certificate or a bond is
  // chosen by name rather than by an id nobody could be expected to know.
  const onFile = await getDocuments(actor.data, 'person', actor.data.personId);
  const documents: LibraryDocument[] = isErr(onFile)
    ? []
    : onFile.data.map((document) => ({
        id: document.id,
        label: `${document.fileName} — ${document.category.toLowerCase().replace(/_/g, ' ')}`,
      }));

  let colleagues: Colleague[] = [];
  const orgUnitId = isErr(assignment) ? null : (assignment.data?.orgUnitId ?? null);
  if (orgUnitId !== null) {
    const inUnit = await searchAffiliations(actor.data, { orgUnitId, pageSize: 100 });
    if (!isErr(inUnit)) {
      const names = await getPersonSummaries(
        actor.data,
        inUnit.data.data.map((row) => row.personId),
      );
      const nameById = isErr(names)
        ? new Map<string, string>()
        : new Map(names.data.map((person) => [person.id, person.displayName]));
      colleagues = inUnit.data.data
        .filter((row) => row.id !== affiliation.id)
        .map((row) => ({
          affiliationId: row.id,
          name: nameById.get(row.personId) ?? 'A colleague',
        }));
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <Link href="/leave" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← My leave
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Apply for leave</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Check the dates before you submit. The panel shows what the days will actually cost, which holidays
          are free, and where the days go if your balance does not cover them.
        </p>
      </div>

      {types.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          <p className="font-medium">There is no leave type available to you today.</p>
        </div>
      ) : (
        <ApplyForm
          affiliationId={affiliation.id}
          types={types}
          colleagues={colleagues}
          documents={documents}
          today={today.toISOString().slice(0, 10)}
        />
      )}

      {refused.length > 0 && (
        <details className="border-border rounded-lg border">
          <summary className="hover:bg-muted/40 cursor-pointer px-4 py-2.5 text-sm font-medium">
            Why {refused.length} other {refused.length === 1 ? 'type is' : 'types are'} not on the list
          </summary>
          <div className="border-border border-t px-4 py-4">
            <ul className="space-y-2 text-sm">
              {refused.map((verdict) => (
                <li key={verdict.code}>
                  <span className="font-mono text-xs">{verdict.code}</span>{' '}
                  <span className="text-muted-foreground">— {verdict.reasons.join('; ')}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </div>
  );
}
