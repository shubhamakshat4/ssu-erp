import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput, humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/modules/platform/access/api';
import {
  LOCATION_TYPES,
  getCostCenters,
  getGrades,
  getLegalEntities,
  getLocations,
} from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { Disclosure, Section } from '../../section';
import { createCostCenterAction, createGradeAction, createLocationAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function MastersPage() {
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [grades, costCenters, locations, entities] = await Promise.all([
    getGrades(actor.data, true),
    getCostCenters(actor.data),
    getLocations(actor.data),
    getLegalEntities(actor.data),
  ]);
  if (isErr(grades)) return <ErrorPanel error={grades.error} />;
  if (isErr(costCenters)) return <ErrorPanel error={costCenters.error} />;
  if (isErr(locations)) return <ErrorPanel error={locations.error} />;
  if (isErr(entities)) return <ErrorPanel error={entities.error} />;

  const locationById = new Map(locations.data.map((row) => [row.id, row]));

  return (
    <div className="space-y-8">
      <div>
        <Link href="/organisation" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← Organisation
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Masters</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Grades, cost centres and locations. Referenced by assignments, so a code here is a code everywhere.
        </p>
      </div>

      <Section title="Legal entities">
        {entities.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            None yet. Run <code>pnpm seed</code>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">PAN</th>
                  <th className="px-3 py-2 font-medium">TAN</th>
                  <th className="px-3 py-2 font-medium">GSTIN</th>
                  <th className="px-3 py-2 font-medium">PF code</th>
                </tr>
              </thead>
              <tbody className="divide-border divide-y">
                {entities.data.map((entity) => (
                  <tr key={entity.id}>
                    <td className="px-3 py-2 font-mono text-xs">{entity.code}</td>
                    <td className="px-3 py-2 font-medium">{entity.name}</td>
                    <td className="text-muted-foreground px-3 py-2 font-mono text-xs">{entity.pan ?? '—'}</td>
                    <td className="text-muted-foreground px-3 py-2 font-mono text-xs">{entity.tan ?? '—'}</td>
                    <td className="text-muted-foreground px-3 py-2 font-mono text-xs">{entity.gstin ?? '—'}</td>
                    <td className="text-muted-foreground px-3 py-2 font-mono text-xs">
                      {entity.pfEstablishmentCode ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-muted-foreground mt-3 text-xs">
              These are registration numbers of the institution, not of a person, so they are shown in the clear.
              Personal identifiers are masked — see any person’s record.
            </p>
          </div>
        )}
      </Section>

      <Section title="Grades" description="Higher level is more senior.">
        {grades.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">None yet.</p>
        ) : (
          <ul className="divide-border divide-y text-sm">
            {grades.data.map((grade) => (
              <li key={grade.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-20 font-mono text-xs">{grade.code}</span>
                <span className="font-medium">{grade.name}</span>
                <span className="text-muted-foreground text-xs">level {grade.level}</span>
                {grade.payScaleReference !== null && (
                  <span className="text-muted-foreground text-xs">{grade.payScaleReference}</span>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4">
          <Disclosure summary="Create a grade">
            <ActionForm action={createGradeAction} submitLabel="Create grade">
              <div className="grid gap-4 sm:grid-cols-4">
                <Field label="Code" htmlFor="gradeCode">
                  <TextInput id="gradeCode" name="code" required maxLength={30} className="font-mono" />
                </Field>
                <Field label="Name" htmlFor="gradeName">
                  <TextInput id="gradeName" name="name" required maxLength={160} />
                </Field>
                <Field label="Level" htmlFor="gradeLevel" hint="Higher is more senior">
                  <TextInput id="gradeLevel" name="level" type="number" min={1} max={999} required />
                </Field>
                <Field label="Pay scale reference" htmlFor="payScale">
                  <TextInput id="payScale" name="payScaleReference" maxLength={120} />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </div>
      </Section>

      <Section title="Cost centres">
        {costCenters.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">None yet.</p>
        ) : (
          <ul className="divide-border divide-y text-sm">
            {costCenters.data.map((centre) => (
              <li key={centre.id} className="flex items-center gap-3 py-2">
                <span className="w-20 font-mono text-xs">{centre.code}</span>
                <span className="font-medium">{centre.name}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4">
          <Disclosure summary="Create a cost centre">
            <ActionForm action={createCostCenterAction} submitLabel="Create cost centre">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Legal entity" htmlFor="ccEntity">
                  <select
                    id="ccEntity"
                    name="legalEntityId"
                    required
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    {entities.data.map((entity) => (
                      <option key={entity.id} value={entity.id}>
                        {entity.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Code" htmlFor="ccCode">
                  <TextInput id="ccCode" name="code" required maxLength={30} className="font-mono" />
                </Field>
                <Field label="Name" htmlFor="ccName">
                  <TextInput id="ccName" name="name" required maxLength={160} />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </div>
      </Section>

      <Section
        title="Locations"
        description="Coordinates and geofence radius are captured now because attendance consumes them in Release 2."
      >
        {locations.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">None yet.</p>
        ) : (
          <ul className="divide-border divide-y text-sm">
            {locations.data.map((location) => (
              <li key={location.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="w-20 font-mono text-xs">{location.code}</span>
                <span className="font-medium">{location.name}</span>
                <span className="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5 text-xs">
                  {humanise(location.type)}
                </span>
                {location.parentId !== null && (
                  <span className="text-muted-foreground text-xs">
                    in {locationById.get(location.parentId)?.name ?? 'unknown'}
                  </span>
                )}
                {location.latitude !== null && location.longitude !== null && (
                  <span className="text-muted-foreground font-mono text-xs">
                    {location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4">
          <Disclosure summary="Create a location">
            <ActionForm action={createLocationAction} submitLabel="Create location">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Code" htmlFor="locCode">
                  <TextInput id="locCode" name="code" required maxLength={30} className="font-mono" />
                </Field>
                <Field label="Name" htmlFor="locName">
                  <TextInput id="locName" name="name" required maxLength={160} />
                </Field>
                <Field label="Type" htmlFor="locType">
                  <EnumSelect id="locType" name="type" options={LOCATION_TYPES} defaultValue="BUILDING" />
                </Field>
                <Field label="Within" htmlFor="locParent">
                  <select
                    id="locParent"
                    name="parentId"
                    defaultValue=""
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    <option value="">(top level)</option>
                    {locations.data.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Latitude" htmlFor="lat">
                  <TextInput id="lat" name="latitude" type="number" step="0.000001" min={-90} max={90} />
                </Field>
                <Field label="Longitude" htmlFor="lng">
                  <TextInput id="lng" name="longitude" type="number" step="0.000001" min={-180} max={180} />
                </Field>
                <Field label="Address" htmlFor="locAddress" className="sm:col-span-2">
                  <TextInput id="locAddress" name="address" maxLength={400} />
                </Field>
                <Field label="Geofence radius (m)" htmlFor="geofence">
                  <TextInput id="geofence" name="geofenceRadiusM" type="number" min={0} />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </div>
      </Section>
    </div>
  );
}
