import { Field } from '@/components/field';
import type { Choice } from '@/modules/platform/organisation/api';

/**
 * Where an assignment sits.
 *
 * Phase 1 shipped these as raw UUID inputs because the organisation master did
 * not exist. They are pickers now. The columns still carry no foreign key and
 * no Prisma relation — the options are fetched through the organisation
 * module's service and passed in, so no module boundary is crossed here.
 */
export interface OrgReferenceChoices {
  readonly orgUnits: readonly Choice[];
  readonly designations: readonly Choice[];
  readonly grades: readonly Choice[];
  readonly costCenters: readonly Choice[];
  readonly locations: readonly Choice[];
}

const SELECT_CLASS = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm';

function Picker({
  id,
  name,
  options,
  defaultValue,
  emptyLabel,
}: {
  id: string;
  name: string;
  options: readonly Choice[];
  defaultValue?: string | null;
  emptyLabel: string;
}) {
  // Options carry an optional group, so a long designation list reads as
  // teaching and non-teaching rather than as one alphabetical run.
  const groups = [...new Set(options.map((option) => option.group).filter((g): g is string => g !== undefined))];

  return (
    <select id={id} name={name} defaultValue={defaultValue ?? ''} className={SELECT_CLASS}>
      <option value="">{emptyLabel}</option>
      {groups.length === 0
        ? options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))
        : groups.map((group) => (
            <optgroup key={group} label={group}>
              {options
                .filter((option) => option.group === group)
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
            </optgroup>
          ))}
    </select>
  );
}

export function OrgReferenceFields({
  choices,
  idPrefix = 'new',
  reportsToOptions = [],
  defaults,
}: {
  choices: OrgReferenceChoices;
  idPrefix?: string;
  /** Colleagues who could be the supervisor. Resolved by the page, not here. */
  reportsToOptions?: readonly Choice[];
  defaults?: {
    orgUnitId?: string | null;
    designationId?: string | null;
    gradeId?: string | null;
    costCenterId?: string | null;
    locationId?: string | null;
    reportsToAffiliationId?: string | null;
  };
}) {
  const empty = choices.orgUnits.length === 0 && choices.designations.length === 0;

  return (
    <fieldset className="border-border rounded-md border p-4">
      <legend className="text-muted-foreground px-1 text-xs uppercase">Where this sits</legend>

      {empty && (
        <p className="text-muted-foreground mb-4 text-xs">
          No organisation units or designations exist yet. Create them under Organisation, or run{' '}
          <code>pnpm seed</code>.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Org unit" htmlFor={`${idPrefix}-orgUnitId`}>
          <Picker
            id={`${idPrefix}-orgUnitId`}
            name="orgUnitId"
            options={choices.orgUnits}
            defaultValue={defaults?.orgUnitId}
            emptyLabel="Not set"
          />
        </Field>
        <Field label="Designation" htmlFor={`${idPrefix}-designationId`}>
          <Picker
            id={`${idPrefix}-designationId`}
            name="designationId"
            options={choices.designations}
            defaultValue={defaults?.designationId}
            emptyLabel="Not set"
          />
        </Field>
        <Field label="Grade" htmlFor={`${idPrefix}-gradeId`}>
          <Picker
            id={`${idPrefix}-gradeId`}
            name="gradeId"
            options={choices.grades}
            defaultValue={defaults?.gradeId}
            emptyLabel="Not set"
          />
        </Field>
        <Field label="Cost centre" htmlFor={`${idPrefix}-costCenterId`}>
          <Picker
            id={`${idPrefix}-costCenterId`}
            name="costCenterId"
            options={choices.costCenters}
            defaultValue={defaults?.costCenterId}
            emptyLabel="Not set"
          />
        </Field>
        <Field label="Location" htmlFor={`${idPrefix}-locationId`}>
          <Picker
            id={`${idPrefix}-locationId`}
            name="locationId"
            options={choices.locations}
            defaultValue={defaults?.locationId}
            emptyLabel="Not set"
          />
        </Field>
        <Field
          label="Reports to"
          htmlFor={`${idPrefix}-reportsToAffiliationId`}
          hint="Used by the reporting chain; approval routing uses the designation mapping"
        >
          <Picker
            id={`${idPrefix}-reportsToAffiliationId`}
            name="reportsToAffiliationId"
            options={reportsToOptions}
            defaultValue={defaults?.reportsToAffiliationId}
            emptyLabel="Nobody"
          />
        </Field>
      </div>
    </fieldset>
  );
}
