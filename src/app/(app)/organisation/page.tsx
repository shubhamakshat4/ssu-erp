import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput, humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import {
  ORG_UNIT_TYPES,
  getLegalEntities,
  getOrgTree,
  getOrganisationChoices,
} from '@/modules/platform/organisation/api';
import { OrgTreePanel } from '@/modules/platform/organisation/api/ui';

import { ErrorPanel } from '../error-panel';
import { Disclosure, Section } from '../section';

import {
  createOrgUnitAction,
  moveOrgUnitAction,
  renameOrgUnitAction,
  reparentOrgUnitAction,
  setOrgUnitStatusAction,
  setUnitHeadAction,
} from './actions';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function OrganisationPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  // The tree is resolved as of a date. Changing it is how a rename or a
  // reorganisation is shown to have been recorded rather than applied
  // retroactively — the acceptance criterion for this phase.
  const asOfParam = typeof params.asOf === 'string' && params.asOf !== '' ? params.asOf : undefined;
  const asOf = asOfParam === undefined ? new Date() : new Date(`${asOfParam}T00:00:00.000Z`);
  const asOfLabel = asOf.toISOString().slice(0, 10);
  const includeInactive = params.includeInactive === 'true';
  const today = new Date().toISOString().slice(0, 10);

  const [tree, choices, entities] = await Promise.all([
    getOrgTree(actor.data, { asOf, includeInactive }),
    getOrganisationChoices(actor.data),
    getLegalEntities(actor.data),
  ]);

  if (isErr(tree)) return <ErrorPanel error={tree.error} />;
  if (isErr(choices)) return <ErrorPanel error={choices.error} />;
  if (isErr(entities)) return <ErrorPanel error={entities.error} />;

  const canManage = actor.data.permissions.has(PERMISSIONS.ORG_UNIT_MANAGE);
  const hasEntity = entities.data.length > 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Organisation</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Arbitrary depth. Renames, moves and head changes are effective-dated, so a report run for a past date
            resolves the structure that was true then.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="secondary">
            <Link href="/organisation/designations">Designations</Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/organisation/masters">Masters</Link>
          </Button>
        </div>
      </div>

      <form method="get" className="border-border flex flex-wrap items-end gap-4 rounded-lg border p-4">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Tree as of</span>
          <input
            type="date"
            name="asOf"
            defaultValue={asOfLabel}
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="includeInactive" value="true" defaultChecked={includeInactive} />
          Include inactive units
        </label>
        <Button type="submit" variant="secondary">
          Show
        </Button>
        {asOfParam !== undefined && (
          <Button asChild variant="ghost">
            <Link href="/organisation">Today</Link>
          </Button>
        )}
      </form>

      {!hasEntity && (
        <div className="border-border rounded-lg border border-dashed p-6 text-sm">
          <p className="font-medium">No legal entity exists yet.</p>
          <p className="text-muted-foreground mt-1">
            Everything hangs off a legal entity. Run <code>pnpm seed</code> to create the configured one, then
            reload.
          </p>
        </div>
      )}

      <Section title={`Structure as of ${asOfLabel}`}>
        <OrgTreePanel
          nodes={tree.data}
          moveTargets={choices.data.orgUnits.map((unit) => ({ id: unit.id, label: unit.label }))}
          canManage={canManage}
          asOfLabel={asOfLabel}
          moveAction={moveOrgUnitAction}
        />
      </Section>

      {canManage && hasEntity && (
        <Section title="Maintain the structure">
          <div className="space-y-2">
            <Disclosure summary="Create a unit">
              <ActionForm action={createOrgUnitAction} submitLabel="Create unit">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Legal entity" htmlFor="legalEntityId">
                    <select
                      id="legalEntityId"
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
                  <Field label="Parent unit" htmlFor="parentId" hint="Leave blank for a top-level unit">
                    <select
                      id="parentId"
                      name="parentId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">(top level)</option>
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Type" htmlFor="type">
                    <EnumSelect id="type" name="type" options={ORG_UNIT_TYPES} defaultValue="DEPARTMENT" />
                  </Field>
                  <Field label="Code" htmlFor="code" hint="Uppercase, stable across renames">
                    <TextInput id="code" name="code" required maxLength={30} className="font-mono" />
                  </Field>
                  <Field label="Name" htmlFor="name">
                    <TextInput id="name" name="name" required maxLength={160} />
                  </Field>
                  <Field label="Short name" htmlFor="shortName">
                    <TextInput id="shortName" name="shortName" maxLength={60} />
                  </Field>
                  <Field label="Cost centre" htmlFor="costCenterId">
                    <select
                      id="costCenterId"
                      name="costCenterId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">Not set</option>
                      {choices.data.costCenters.map((centre) => (
                        <option key={centre.id} value={centre.id}>
                          {centre.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Effective from" htmlFor="effectiveFrom" hint="When this unit came into being">
                    <TextInput id="effectiveFrom" name="effectiveFrom" type="date" defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>

            <Disclosure summary="Rename a unit">
              <p className="text-muted-foreground mb-4 text-xs">
                The old name is kept against the period it applied to. Set the tree date above to before this
                change to see it.
              </p>
              <ActionForm action={renameOrgUnitAction} submitLabel="Rename">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Unit" htmlFor="renameUnit">
                    <select
                      id="renameUnit"
                      name="orgUnitId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="New name" htmlFor="renameName">
                    <TextInput id="renameName" name="name" required maxLength={160} />
                  </Field>
                  <Field label="Effective from" htmlFor="renameFrom">
                    <TextInput id="renameFrom" name="effectiveFrom" type="date" required defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>

            <Disclosure summary="Move a unit with an effective date">
              <ActionForm action={reparentOrgUnitAction} submitLabel="Move unit">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Unit" htmlFor="moveUnit">
                    <select
                      id="moveUnit"
                      name="orgUnitId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="New parent" htmlFor="moveParent">
                    <select
                      id="moveParent"
                      name="newParentId"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">(top level)</option>
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Effective from" htmlFor="moveFrom">
                    <TextInput id="moveFrom" name="effectiveFrom" type="date" required defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>

            <Disclosure summary="Set the head of a unit">
              <ActionForm action={setUnitHeadAction} submitLabel="Record head">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Unit" htmlFor="headUnit">
                    <select
                      id="headUnit"
                      name="orgUnitId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label="Head (affiliation id)"
                    htmlFor="headAffiliation"
                    hint="From the person’s affiliation. The ASM-13 approval fallback uses this."
                  >
                    <TextInput id="headAffiliation" name="headAffiliationId" className="font-mono text-xs" />
                  </Field>
                  <Field label="Effective from" htmlFor="headFrom">
                    <TextInput id="headFrom" name="effectiveFrom" type="date" required defaultValue={today} />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>

            <Disclosure summary="Activate or deactivate a unit">
              <p className="text-muted-foreground mb-4 text-xs">
                Deactivation is blocked while people are still assigned or sub-units are still active, and the
                message says how many of each.
              </p>
              <ActionForm action={setOrgUnitStatusAction} submitLabel="Apply">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Unit" htmlFor="statusUnit">
                    <select
                      id="statusUnit"
                      name="orgUnitId"
                      required
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      {choices.data.orgUnits.map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Status" htmlFor="unitStatus">
                    <EnumSelect
                      id="unitStatus"
                      name="status"
                      options={['ACTIVE', 'INACTIVE']}
                      defaultValue="INACTIVE"
                    />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>
          </div>
        </Section>
      )}

      <p className="text-muted-foreground text-xs">
        {choices.data.orgUnits.length} active {choices.data.orgUnits.length === 1 ? 'unit' : 'units'} ·{' '}
        {humanise(includeInactive ? 'INCLUDING_INACTIVE' : 'ACTIVE_ONLY')}
      </p>
    </div>
  );
}
