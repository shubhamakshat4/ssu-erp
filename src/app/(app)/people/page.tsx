import Link from 'next/link';

import { humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { personSearchSchema } from '@/lib/contracts';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/modules/platform/access/api';
import {
  AFFILIATION_STATUSES,
  CADRES,
  EMPLOYMENT_CATEGORIES,
  searchAffiliations,
} from '@/modules/platform/affiliation/api';
import { PERSON_STATUSES, searchPersons } from '@/modules/platform/identity/api';
import { getOrganisationChoices } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../error-panel';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function PeoplePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const search = personSearchSchema.safeParse(params);
  const query = search.success ? search.data : { page: 1 };

  const cadre = typeof params.cadre === 'string' && params.cadre !== '' ? params.cadre : undefined;
  const category = typeof params.category === 'string' && params.category !== '' ? params.category : undefined;
  const affiliationStatus =
    typeof params.affiliationStatus === 'string' && params.affiliationStatus !== ''
      ? params.affiliationStatus
      : undefined;
  const orgUnitId = typeof params.orgUnitId === 'string' && params.orgUnitId !== '' ? params.orgUnitId : undefined;

  const filteringByAffiliation =
    cadre !== undefined || category !== undefined || affiliationStatus !== undefined || orgUnitId !== undefined;

  // Cadre, category, department and affiliation status live in the affiliation
  // module, so they are resolved through its service and joined by person id in
  // memory. No cross-module SQL join (CLAUDE.md §2.3 rule 3).
  let restrictToPersonIds: ReadonlySet<string> | null = null;
  if (filteringByAffiliation) {
    const affiliations = await searchAffiliations(actor.data, {
      cadre: cadre as 'TEACHING' | 'NON_TEACHING' | undefined,
      employmentCategory: category as never,
      status: affiliationStatus as never,
      orgUnitId,
      pageSize: 200,
    });
    if (isErr(affiliations)) return <ErrorPanel error={affiliations.error} />;
    restrictToPersonIds = new Set(affiliations.data.data.map((row) => row.personId));
  }

  const choices = await getOrganisationChoices(actor.data);
  if (isErr(choices)) return <ErrorPanel error={choices.error} />;

  const people = await searchPersons(actor.data, {
    query: query.query,
    status: query.status,
    page: query.page,
    pageSize: 25,
  });
  if (isErr(people)) return <ErrorPanel error={people.error} />;

  const rows =
    restrictToPersonIds === null
      ? people.data.data
      : people.data.data.filter((person) => restrictToPersonIds.has(person.id));

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">People</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            One record per human being, forever. Employment lives on the affiliation, not here.
          </p>
        </div>
        <Button asChild>
          <Link href="/people/new">Add a person</Link>
        </Button>
      </div>

      <form className="border-border grid gap-4 rounded-lg border p-4 md:grid-cols-5" method="get">
        <label className="space-y-1.5 md:col-span-2">
          <span className="text-sm font-medium">Search</span>
          <input
            name="query"
            defaultValue={query.query ?? ''}
            placeholder="Name or university id"
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          />
        </label>

        <label className="space-y-1.5">
          <span className="text-sm font-medium">Cadre</span>
          <select
            name="cadre"
            defaultValue={cadre ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {CADRES.map((value) => (
              <option key={value} value={value}>
                {humanise(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-sm font-medium">Category</span>
          <select
            name="category"
            defaultValue={category ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {EMPLOYMENT_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {humanise(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-sm font-medium">Employment status</span>
          <select
            name="affiliationStatus"
            defaultValue={affiliationStatus ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {AFFILIATION_STATUSES.map((value) => (
              <option key={value} value={value}>
                {humanise(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-sm font-medium">Person status</span>
          <select
            name="status"
            defaultValue={query.status ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {PERSON_STATUSES.map((value) => (
              <option key={value} value={value}>
                {humanise(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 md:col-span-3">
          <span className="text-sm font-medium">Department</span>
          <select
            name="orgUnitId"
            defaultValue={orgUnitId ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {choices.data.orgUnits.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex items-end gap-2 md:col-span-1">
          <Button type="submit" variant="secondary">
            Apply
          </Button>
          <Button asChild variant="ghost">
            <Link href="/people">Clear</Link>
          </Button>
        </div>
      </form>

      {rows.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          <p className="font-medium">No people match those filters.</p>
          <p className="mt-1">
            {people.data.meta.total === 0
              ? 'Nobody has been added yet. Start with “Add a person”.'
              : 'Try widening the filters.'}
          </p>
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">University id</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Mobile</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((person) => (
                <tr key={person.id} className="hover:bg-muted/30">
                  <td className="px-4 py-3 font-mono text-xs">{person.universityId}</td>
                  <td className="px-4 py-3">
                    <Link href={`/people/${person.id}`} className="font-medium underline-offset-4 hover:underline">
                      {person.displayName}
                    </Link>
                  </td>
                  <td className="text-muted-foreground px-4 py-3">{person.personalEmail ?? '—'}</td>
                  <td className="text-muted-foreground px-4 py-3">{person.personalMobile ?? '—'}</td>
                  <td className="px-4 py-3">{humanise(person.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-muted-foreground text-xs">
        {rows.length} shown of {people.data.meta.total} {people.data.meta.total === 1 ? 'person' : 'people'}
        {filteringByAffiliation && ' (affiliation filters applied)'}.
      </p>
    </div>
  );
}
