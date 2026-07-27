import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput, humanise } from '@/components/field';
import { Button } from '@/components/ui/button';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { getCorrectionRequests, searchEmployees } from '@/modules/business/employee/api';
import { PERMISSIONS } from '@/modules/platform/access/api';
import {
  AFFILIATION_STATUSES,
  AFFILIATION_TYPES,
  CADRES,
  EMPLOYMENT_CATEGORIES,
} from '@/modules/platform/affiliation/api';
import { getOrganisationChoices } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../error-panel';
import { Disclosure, Section } from '../section';

import { confirmEmployeeAction, createEmployeeAction, resolveCorrectionAction } from './actions';

export const dynamic = 'force-dynamic';

function text(params: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const [employees, choices, corrections] = await Promise.all([
    searchEmployees(actor.data, {
      cadre: text(params, 'cadre') as never,
      employmentCategory: text(params, 'category') as never,
      orgUnitId: text(params, 'orgUnitId'),
      designationId: text(params, 'designationId'),
      status: text(params, 'status') as never,
      pageSize: 200,
    }),
    getOrganisationChoices(actor.data),
    getCorrectionRequests(actor.data, { pendingOnly: true }),
  ]);

  if (isErr(employees)) return <ErrorPanel error={employees.error} />;
  if (isErr(choices)) return <ErrorPanel error={choices.error} />;

  const canCreate = actor.data.permissions.has(PERMISSIONS.EMPLOYEE_CREATE);
  const canImport = actor.data.permissions.has(PERMISSIONS.EMPLOYEE_IMPORT);
  const canUpdate = actor.data.permissions.has(PERMISSIONS.EMPLOYEE_UPDATE);
  const today = new Date().toISOString().slice(0, 10);

  const unitLabel = new Map(choices.data.orgUnits.map((unit) => [unit.id, unit.label.replace(/^—\s*/g, '')]));
  const designationLabel = new Map(choices.data.designations.map((row) => [row.id, row.label]));
  const pending = isErr(corrections) ? [] : corrections.data;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Employees</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Person, employment and profile joined by id — three modules, no cross-module join.
          </p>
        </div>
        {canImport && (
          <Button asChild variant="secondary">
            <Link href="/employees/import">Bulk import</Link>
          </Button>
        )}
      </div>

      <form method="get" className="border-border grid gap-4 rounded-lg border p-4 md:grid-cols-5">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Cadre</span>
          <select
            name="cadre"
            defaultValue={text(params, 'cadre') ?? ''}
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
            defaultValue={text(params, 'category') ?? ''}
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
          <span className="text-sm font-medium">Department</span>
          <select
            name="orgUnitId"
            defaultValue={text(params, 'orgUnitId') ?? ''}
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
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Designation</span>
          <select
            name="designationId"
            defaultValue={text(params, 'designationId') ?? ''}
            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
          >
            <option value="">Any</option>
            {choices.data.designations.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Status</span>
          <select
            name="status"
            defaultValue={text(params, 'status') ?? ''}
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
        <div className="flex items-end gap-2 md:col-span-5">
          <Button type="submit" variant="secondary">
            Apply
          </Button>
          <Button asChild variant="ghost">
            <Link href="/employees">Clear</Link>
          </Button>
        </div>
      </form>

      {employees.data.length === 0 ? (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          <p className="font-medium">No employees match those filters.</p>
        </div>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Employee no.</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Department</th>
                <th className="px-4 py-3 font-medium">Designation</th>
                <th className="px-4 py-3 font-medium">Cadre</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {employees.data.map((employee) => (
                <tr key={employee.affiliationId} className="hover:bg-muted/30">
                  <td className="px-4 py-3 font-mono text-xs">{employee.employeeNumber ?? '—'}</td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/people/${employee.personId}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {employee.displayName}
                    </Link>
                    <br />
                    <span className="text-muted-foreground font-mono text-xs">{employee.universityId}</span>
                  </td>
                  <td className="px-4 py-3">
                    {employee.orgUnitId === null ? '—' : (unitLabel.get(employee.orgUnitId) ?? '—')}
                  </td>
                  <td className="px-4 py-3">
                    {employee.designationId === null
                      ? '—'
                      : (designationLabel.get(employee.designationId) ?? '—')}
                  </td>
                  <td className="px-4 py-3">{humanise(employee.cadre)}</td>
                  <td className="text-muted-foreground px-4 py-3 font-mono text-xs">
                    {employee.dateOfJoining?.toISOString().slice(0, 10) ?? '—'}
                  </td>
                  <td className="px-4 py-3">{humanise(employee.affiliationStatus)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-muted-foreground text-xs">
        {employees.data.length} {employees.data.length === 1 ? 'employee' : 'employees'}.
      </p>

      {canUpdate && pending.length > 0 && (
        <Section
          title={`Correction requests (${pending.length})`}
          description="Self-service is read-only, so an employee asks rather than edits. Joining dates and bank details stay under HR's control."
        >
          <ul className="divide-border divide-y text-sm">
            {pending.map((request) => (
              <li key={request.id} className="py-3">
                <p>
                  <span className="font-medium">{request.fieldKey}</span>{' '}
                  <span className="text-muted-foreground">
                    {request.currentValue ?? '(not set)'} → {request.requestedValue}
                  </span>
                </p>
                {request.reason !== null && (
                  <p className="text-muted-foreground mt-0.5 text-xs">{request.reason}</p>
                )}
                <div className="mt-2">
                  <ActionForm action={resolveCorrectionAction} submitLabel="Record decision">
                    <input type="hidden" name="correctionId" value={request.id} />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Outcome" htmlFor={`out-${request.id}`}>
                        <EnumSelect
                          id={`out-${request.id}`}
                          name="status"
                          options={['ACCEPTED', 'REJECTED']}
                          defaultValue="ACCEPTED"
                        />
                      </Field>
                      <Field label="Note" htmlFor={`note-${request.id}`} className="sm:col-span-2">
                        <TextInput id={`note-${request.id}`} name="note" maxLength={500} />
                      </Field>
                    </div>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {canCreate && (
        <Section
          title="Add an employee"
          description="Person, then employment, then assignment, then profile — created together, with the initial leave credit triggered by the employment-started event."
        >
          <ActionForm action={createEmployeeAction} submitLabel="Create employee">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="First name" htmlFor="firstName">
                <TextInput id="firstName" name="firstName" required maxLength={80} />
              </Field>
              <Field label="Middle name" htmlFor="middleName">
                <TextInput id="middleName" name="middleName" maxLength={80} />
              </Field>
              <Field label="Last name" htmlFor="lastName">
                <TextInput id="lastName" name="lastName" required maxLength={80} />
              </Field>
              <Field label="Date of birth" htmlFor="dateOfBirth">
                <TextInput id="dateOfBirth" name="dateOfBirth" type="date" />
              </Field>
              <Field label="Gender" htmlFor="gender">
                <EnumSelect
                  id="gender"
                  name="gender"
                  options={['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']}
                  defaultValue="UNDISCLOSED"
                />
              </Field>
              <Field label="Personal email" htmlFor="personalEmail">
                <TextInput id="personalEmail" name="personalEmail" type="email" maxLength={120} />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Type" htmlFor="type">
                <EnumSelect id="type" name="type" options={AFFILIATION_TYPES} defaultValue="EMPLOYMENT" />
              </Field>
              <Field label="Category" htmlFor="employmentCategory">
                <EnumSelect
                  id="employmentCategory"
                  name="employmentCategory"
                  options={EMPLOYMENT_CATEGORIES}
                  defaultValue="REGULAR"
                />
              </Field>
              <Field label="Cadre" htmlFor="cadre" hint="Drives most leave rules">
                <EnumSelect id="cadre" name="cadre" options={CADRES} defaultValue="TEACHING" />
              </Field>
              <Field label="Date of joining" htmlFor="dateOfJoining">
                <TextInput id="dateOfJoining" name="dateOfJoining" type="date" required defaultValue={today} />
              </Field>
              <Field label="Opening status" htmlFor="initialStatus" hint="Six months probation (ASM-16)">
                <EnumSelect
                  id="initialStatus"
                  name="initialStatus"
                  options={['PROBATION', 'CONFIRMED', 'PROBATION_EXTENDED']}
                  defaultValue="PROBATION"
                />
              </Field>
              <Field label="Employee number" htmlFor="employeeNumber" hint="Blank to allocate (ASM-21)">
                <TextInput id="employeeNumber" name="employeeNumber" maxLength={40} />
              </Field>
            </div>

            <fieldset className="border-border rounded-md border p-4">
              <legend className="text-muted-foreground px-1 text-xs uppercase">Where they sit</legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Legal entity" htmlFor="legalEntityId">
                  <select
                    id="legalEntityId"
                    name="legalEntityId"
                    defaultValue={choices.data.legalEntities[0]?.id ?? ''}
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    <option value="">Not set</option>
                    {choices.data.legalEntities.map((entity) => (
                      <option key={entity.id} value={entity.id}>
                        {entity.label}
                      </option>
                    ))}
                  </select>
                </Field>
                {(
                  [
                    ['orgUnitId', 'Department', choices.data.orgUnits],
                    ['designationId', 'Designation', choices.data.designations],
                    ['gradeId', 'Grade', choices.data.grades],
                    ['costCenterId', 'Cost centre', choices.data.costCenters],
                    ['locationId', 'Location', choices.data.locations],
                  ] as const
                ).map(([name, label, options]) => (
                  <Field key={name} label={label} htmlFor={name}>
                    <select
                      id={name}
                      name={name}
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">Not set</option>
                      {options.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
            </fieldset>

            <fieldset className="border-border rounded-md border p-4">
              <legend className="text-muted-foreground px-1 text-xs uppercase">
                Profile — bank details are encrypted and masked
              </legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Official email" htmlFor="officialEmail">
                  <TextInput id="officialEmail" name="officialEmail" type="email" maxLength={120} />
                </Field>
                <Field label="Official mobile" htmlFor="officialMobile">
                  <TextInput id="officialMobile" name="officialMobile" maxLength={20} />
                </Field>
                <Field label="Emergency contact" htmlFor="emergencyContactName">
                  <TextInput id="emergencyContactName" name="emergencyContactName" maxLength={120} />
                </Field>
                <Field label="Emergency phone" htmlFor="emergencyContactPhone">
                  <TextInput id="emergencyContactPhone" name="emergencyContactPhone" maxLength={20} />
                </Field>
                <Field label="Bank account" htmlFor="bankAccount">
                  <TextInput id="bankAccount" name="bankAccount" maxLength={40} />
                </Field>
                <Field label="IFSC" htmlFor="ifsc">
                  <TextInput id="ifsc" name="ifsc" maxLength={20} />
                </Field>
              </div>
            </fieldset>
          </ActionForm>
        </Section>
      )}

      {canUpdate && employees.data.length > 0 && (
        <Section title="Confirm an employee">
          <Disclosure summary="Record a confirmation">
            <p className="text-muted-foreground mb-4 text-xs">
              Confirmation is the date earned leave accrued during probation becomes available (ASM-16). The
              employment status itself is changed from the person’s record.
            </p>
            <ActionForm action={confirmEmployeeAction} submitLabel="Record confirmation">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Employee" htmlFor="confirmAffiliation">
                  <select
                    id="confirmAffiliation"
                    name="affiliationId"
                    required
                    className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  >
                    {employees.data.map((employee) => (
                      <option key={employee.affiliationId} value={employee.affiliationId}>
                        {employee.displayName} ({employee.employeeNumber ?? employee.universityId})
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Confirmed from" htmlFor="confirmationDate">
                  <TextInput
                    id="confirmationDate"
                    name="confirmationDate"
                    type="date"
                    required
                    defaultValue={today}
                  />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </Section>
      )}
    </div>
  );
}
