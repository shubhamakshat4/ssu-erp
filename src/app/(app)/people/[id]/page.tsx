import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextArea, TextInput, humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/modules/platform/access/api';
import {
  AFFILIATION_TYPES,
  ASSIGNMENT_CHANGE_REASONS,
  ASSIGNMENT_TYPES,
  CADRES,
  EMPLOYMENT_CATEGORIES,
  EMPLOYMENT_STATUSES,
  getAffiliationsForPerson,
  getAssignmentHistory,
  getStatusHistory,
  searchAffiliations,
} from '@/modules/platform/affiliation/api';
import {
  AffiliationTimeline,
  AssignmentHistory,
  StatusHistory,
  isoDay,
} from '@/modules/platform/affiliation/api/ui';
import {
  ADDRESS_TYPES,
  IDENTIFIER_TYPES,
  getAddresses,
  getIdentifiers,
  getPerson,
  getPersonSummaries,
} from '@/modules/platform/identity/api';
import { getOrganisationChoices } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../../error-panel';
import { Disclosure, Section } from '../../section';
import {
  addAddressAction,
  addAssignmentAction,
  addIdentifierAction,
  changeCategoryAction,
  changeEmploymentStatusAction,
  closeAffiliationAction,
  createAffiliationAction,
} from '../actions';

import { OrgReferenceFields } from './org-reference-fields';

export const dynamic = 'force-dynamic';

export default async function PersonDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const person = await getPerson(actor.data, id);
  if (isErr(person)) {
    if (person.error.code === 'NOT_FOUND') notFound();
    return <ErrorPanel error={person.error} />;
  }

  const [affiliations, identifiers, addresses, choices] = await Promise.all([
    getAffiliationsForPerson(actor.data, id),
    getIdentifiers(actor.data, id),
    getAddresses(actor.data, id),
    getOrganisationChoices(actor.data),
  ]);
  if (isErr(affiliations)) return <ErrorPanel error={affiliations.error} />;
  if (isErr(choices)) return <ErrorPanel error={choices.error} />;

  // Assignment and status history is per affiliation, so a person holding two
  // concurrent affiliations shows two independent histories.
  const histories = await Promise.all(
    affiliations.data.map(async (affiliation) => ({
      affiliation,
      assignments: await getAssignmentHistory(actor.data, affiliation.id),
      statuses: await getStatusHistory(actor.data, affiliation.id),
    })),
  );

  // Who this person could report to. Affiliations and the names behind them come
  // from two different modules, joined here by id rather than by a SQL join.
  const colleagues = await searchAffiliations(actor.data, { status: 'ACTIVE', pageSize: 200 });
  const colleagueIds = isErr(colleagues) ? [] : colleagues.data.data.map((row) => row.personId);
  const colleagueNames = await getPersonSummaries(actor.data, colleagueIds);
  const nameByPerson = new Map(
    isErr(colleagueNames) ? [] : colleagueNames.data.map((row) => [row.id, row.displayName] as const),
  );
  const supervisorOptions = isErr(colleagues)
    ? []
    : colleagues.data.data
        .filter((row) => row.personId !== id)
        .map((row) => ({
          id: row.id,
          label: `${nameByPerson.get(row.personId) ?? 'Unknown'} — ${row.employeeNumber ?? row.id.slice(0, 8)}`,
        }));

  const live = affiliations.data.filter((affiliation) => affiliation.status !== 'SEPARATED');
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-8">
      <div>
        <Link href="/people" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← People
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{person.data.displayName}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          <span className="font-mono">{person.data.universityId}</span> · {humanise(person.data.status)}
          {person.data.preferredName !== null && ` · legally ${person.data.legalName}`}
        </p>
      </div>

      <Section title="Profile">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          {[
            ['Legal name', person.data.legalName],
            ['Date of birth', person.data.dateOfBirth ?? '—'],
            ['Gender', person.data.gender === null ? '—' : humanise(person.data.gender)],
            ['Blood group', person.data.bloodGroup === null ? '—' : person.data.bloodGroup.replace('_POSITIVE', '+').replace('_NEGATIVE', '−')],
            ['Nationality', person.data.nationality ?? '—'],
            ['Personal email', person.data.personalEmail ?? '—'],
            ['Personal mobile', person.data.personalMobile ?? '—'],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs uppercase">{label}</dt>
              <dd className="mt-0.5">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground mt-4 text-xs">
          Date of birth is masked unless you hold <code>identity.person.unmask</code>. Each reveal is an audited
          event.
        </p>
      </Section>

      <Section
        title="Affiliations"
        description="A person may hold several concurrently or over time. Exactly one is primary. Closed affiliations stay visible — that is what makes a category change auditable."
      >
        <AffiliationTimeline affiliations={affiliations.data} />

        <div className="mt-4">
          <Disclosure summary="Add an affiliation">
            <ActionForm action={createAffiliationAction} submitLabel="Open affiliation">
              <input type="hidden" name="personId" value={id} />
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Type" htmlFor="type">
                  <EnumSelect id="type" name="type" options={AFFILIATION_TYPES} defaultValue="EMPLOYMENT" />
                </Field>
                <Field label="Employment category" htmlFor="employmentCategory">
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
                <Field label="Start date" htmlFor="startDate">
                  <TextInput id="startDate" name="startDate" type="date" required defaultValue={today} />
                </Field>
                <Field label="End date" htmlFor="endDate" hint="Required for contract, consultant and guest">
                  <TextInput id="endDate" name="endDate" type="date" />
                </Field>
                <Field label="Opening employment status" htmlFor="initialStatus" hint="Six months probation (ASM-16)">
                  <EnumSelect
                    id="initialStatus"
                    name="initialStatus"
                    options={EMPLOYMENT_STATUSES}
                    defaultValue="PROBATION"
                  />
                </Field>
                <Field
                  label="Employee number"
                  htmlFor="employeeNumber"
                  hint="Blank to allocate one (ASM-21)"
                  className="sm:col-span-2"
                >
                  <TextInput id="employeeNumber" name="employeeNumber" maxLength={40} />
                </Field>
                {live.length > 0 && (
                  <Field label="Primary?" htmlFor="isPrimary" hint="Only one live affiliation may be primary">
                    <select
                      id="isPrimary"
                      name="isPrimary"
                      defaultValue=""
                      className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="">No — additional affiliation</option>
                    </select>
                  </Field>
                )}
              </div>
              <OrgReferenceFields choices={choices.data} reportsToOptions={supervisorOptions} />
            </ActionForm>
          </Disclosure>
        </div>
      </Section>

      {histories.map(({ affiliation, assignments, statuses }) => (
        <Section
          key={affiliation.id}
          title={`${humanise(affiliation.employmentCategory)} · ${humanise(affiliation.cadre)}`}
          description={`${isoDay(affiliation.startDate)} → ${isoDay(affiliation.endDate)}${
            affiliation.employeeNumber === null ? '' : ` · employee number ${affiliation.employeeNumber}`
          }`}
        >
          <div className="space-y-6">
            <div>
              <h3 className="text-sm font-semibold">Assignment history</h3>
              <p className="text-muted-foreground mt-0.5 mb-3 text-xs">
                A transfer or promotion inserts a new row and closes the previous one. Existing rows are never
                edited, so a report as of any past date resolves the department that was true then.
              </p>
              {isErr(assignments) ? (
                <ErrorPanel error={assignments.error} />
              ) : (
                <AssignmentHistory assignments={assignments.data} />
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold">Employment status history</h3>
              <p className="text-muted-foreground mt-0.5 mb-3 text-xs">
                Leave eligibility resolves against this, never against the affiliation status.
              </p>
              {isErr(statuses) ? <ErrorPanel error={statuses.error} /> : <StatusHistory history={statuses.data} />}
            </div>

            {affiliation.status !== 'SEPARATED' && (
              <div className="space-y-2">
                <Disclosure summary="Transfer, promote or add additional charge">
                  <ActionForm action={addAssignmentAction} submitLabel="Record assignment">
                    <input type="hidden" name="affiliationId" value={affiliation.id} />
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label="Assignment type" htmlFor={`at-${affiliation.id}`}>
                        <EnumSelect
                          id={`at-${affiliation.id}`}
                          name="assignmentType"
                          options={ASSIGNMENT_TYPES}
                          defaultValue="PRIMARY"
                        />
                      </Field>
                      <Field label="Reason" htmlFor={`cr-${affiliation.id}`}>
                        <EnumSelect
                          id={`cr-${affiliation.id}`}
                          name="changeReason"
                          options={ASSIGNMENT_CHANGE_REASONS}
                          defaultValue="TRANSFER"
                        />
                      </Field>
                      <Field label="Effective from" htmlFor={`ef-${affiliation.id}`}>
                        <TextInput
                          id={`ef-${affiliation.id}`}
                          name="effectiveFrom"
                          type="date"
                          required
                          defaultValue={today}
                        />
                      </Field>
                    </div>
                    <OrgReferenceFields
                      choices={choices.data}
                      idPrefix={affiliation.id}
                      reportsToOptions={supervisorOptions}
                    />
                  </ActionForm>
                </Disclosure>

                <Disclosure summary="Change employment status">
                  <ActionForm action={changeEmploymentStatusAction} submitLabel="Record status change">
                    <input type="hidden" name="affiliationId" value={affiliation.id} />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="New status" htmlFor={`st-${affiliation.id}`}>
                        <EnumSelect
                          id={`st-${affiliation.id}`}
                          name="status"
                          options={EMPLOYMENT_STATUSES}
                          defaultValue="CONFIRMED"
                        />
                      </Field>
                      <Field label="Effective from" htmlFor={`sf-${affiliation.id}`}>
                        <TextInput
                          id={`sf-${affiliation.id}`}
                          name="effectiveFrom"
                          type="date"
                          required
                          defaultValue={today}
                        />
                      </Field>
                    </div>
                    <Field label="Remarks" htmlFor={`sr-${affiliation.id}`}>
                      <TextArea id={`sr-${affiliation.id}`} name="remarks" maxLength={500} />
                    </Field>
                  </ActionForm>
                </Disclosure>

                <Disclosure summary="Change employment category (contract → regular)">
                  <p className="text-muted-foreground mb-4 text-xs">
                    Closes this affiliation the day before and opens a new one on the same person. One person, two
                    category periods — never a second person record.
                  </p>
                  <ActionForm action={changeCategoryAction} submitLabel="Change category">
                    <input type="hidden" name="affiliationId" value={affiliation.id} />
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label="New category" htmlFor={`nc-${affiliation.id}`}>
                        <EnumSelect
                          id={`nc-${affiliation.id}`}
                          name="newCategory"
                          options={EMPLOYMENT_CATEGORIES}
                          defaultValue="REGULAR"
                        />
                      </Field>
                      <Field label="New type" htmlFor={`nt-${affiliation.id}`}>
                        <EnumSelect
                          id={`nt-${affiliation.id}`}
                          name="newType"
                          options={AFFILIATION_TYPES}
                          defaultValue="EMPLOYMENT"
                        />
                      </Field>
                      <Field label="Effective from" htmlFor={`cf-${affiliation.id}`}>
                        <TextInput
                          id={`cf-${affiliation.id}`}
                          name="effectiveFrom"
                          type="date"
                          required
                          defaultValue={today}
                        />
                      </Field>
                    </div>
                  </ActionForm>
                </Disclosure>

                <Disclosure summary="Close this affiliation">
                  <ActionForm action={closeAffiliationAction} submitLabel="Close affiliation">
                    <input type="hidden" name="affiliationId" value={affiliation.id} />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="End date" htmlFor={`ed-${affiliation.id}`}>
                        <TextInput
                          id={`ed-${affiliation.id}`}
                          name="endDate"
                          type="date"
                          required
                          defaultValue={today}
                        />
                      </Field>
                      <Field label="Reason" htmlFor={`rs-${affiliation.id}`}>
                        <TextInput id={`rs-${affiliation.id}`} name="reason" maxLength={500} />
                      </Field>
                    </div>
                  </ActionForm>
                </Disclosure>
              </div>
            )}
          </div>
        </Section>
      ))}

      <Section
        title="Identifiers"
        description="Encrypted at rest with AES-256-GCM. Masked unless you hold identity.identifier.unmask, and each reveal is audited."
      >
        {isErr(identifiers) ? (
          <ErrorPanel error={identifiers.error} />
        ) : identifiers.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">None recorded.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {identifiers.data.map((identifier) => (
              <li key={identifier.id} className="flex items-center gap-3">
                <span className="w-24 font-medium">{humanise(identifier.type)}</span>
                <span className="font-mono">{identifier.value}</span>
                {identifier.isVerified && <span className="text-xs text-green-700">verified</span>}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4">
          <Disclosure summary="Add an identifier">
            <ActionForm action={addIdentifierAction} submitLabel="Save identifier">
              <input type="hidden" name="personId" value={id} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Type" htmlFor="identifierType">
                  <EnumSelect id="identifierType" name="type" options={IDENTIFIER_TYPES} defaultValue="AADHAAR" />
                </Field>
                <Field label="Value" htmlFor="identifierValue" hint="Never stored or logged in the clear">
                  <TextInput id="identifierValue" name="value" required maxLength={64} />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </div>
      </Section>

      <Section title="Addresses" description="Effective-dated. Adding one closes the previous address of that type.">
        {isErr(addresses) ? (
          <ErrorPanel error={addresses.error} />
        ) : addresses.data.length === 0 ? (
          <p className="text-muted-foreground text-sm">None recorded.</p>
        ) : (
          <ul className="space-y-3 text-sm">
            {addresses.data.map((address) => (
              <li key={address.id} className={address.effectiveTo === null ? '' : 'text-muted-foreground'}>
                <span className="font-medium">{humanise(address.type)}</span>{' '}
                <span className="text-xs">
                  ({isoDay(address.effectiveFrom)} → {isoDay(address.effectiveTo)})
                </span>
                <br />
                {[address.line1, address.line2, address.city, address.district, address.state, address.pincode, address.country]
                  .filter(Boolean)
                  .join(', ')}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4">
          <Disclosure summary="Add an address">
            <ActionForm action={addAddressAction} submitLabel="Save address">
              <input type="hidden" name="personId" value={id} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Type" htmlFor="addressType">
                  <EnumSelect id="addressType" name="type" options={ADDRESS_TYPES} defaultValue="CURRENT" />
                </Field>
                <Field label="Effective from" htmlFor="addressFrom">
                  <TextInput id="addressFrom" name="effectiveFrom" type="date" required defaultValue={today} />
                </Field>
                <Field label="Line 1" htmlFor="line1" className="sm:col-span-2">
                  <TextInput id="line1" name="line1" required maxLength={160} />
                </Field>
                <Field label="Line 2" htmlFor="line2" className="sm:col-span-2">
                  <TextInput id="line2" name="line2" maxLength={160} />
                </Field>
                <Field label="City" htmlFor="city">
                  <TextInput id="city" name="city" required maxLength={80} />
                </Field>
                <Field label="District" htmlFor="district">
                  <TextInput id="district" name="district" maxLength={80} />
                </Field>
                <Field label="State" htmlFor="state">
                  <TextInput id="state" name="state" required maxLength={80} defaultValue="Odisha" />
                </Field>
                <Field label="Pincode" htmlFor="pincode">
                  <TextInput id="pincode" name="pincode" required inputMode="numeric" maxLength={6} />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </div>
      </Section>
    </div>
  );
}
