import { Field, TextInput } from '@/components/field';

const REFERENCES = [
  { name: 'orgUnitId', label: 'Org unit' },
  { name: 'designationId', label: 'Designation' },
  { name: 'gradeId', label: 'Grade' },
  { name: 'costCenterId', label: 'Cost centre' },
  { name: 'locationId', label: 'Location' },
  { name: 'reportsToAffiliationId', label: 'Reports to (affiliation id)' },
] as const;

/**
 * Where an assignment sits.
 *
 * These are UUID text inputs because the organisation master arrives in
 * Phase 2; the columns carry no foreign key and no Prisma relation, so a
 * module boundary is not crossed to read them. Phase 2 replaces each of these
 * with a picker backed by the organisation module's service, and tightens the
 * ones that should be mandatory.
 */
export function OrgReferenceFields({ idPrefix = 'new' }: { idPrefix?: string }) {
  return (
    <fieldset className="border-border rounded-md border p-4">
      <legend className="text-muted-foreground px-1 text-xs uppercase">
        Where this sits — awaiting Phase 2 organisation master
      </legend>
      <div className="grid gap-4 sm:grid-cols-3">
        {REFERENCES.map((reference) => (
          <Field key={reference.name} label={reference.label} htmlFor={`${idPrefix}-${reference.name}`}>
            <TextInput
              id={`${idPrefix}-${reference.name}`}
              name={reference.name}
              placeholder="UUID, or leave blank"
              className="font-mono text-xs"
            />
          </Field>
        ))}
      </div>
    </fieldset>
  );
}
