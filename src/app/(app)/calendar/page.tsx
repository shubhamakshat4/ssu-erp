import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput, humanise } from '@/components/field';
import { isErr } from '@/lib/result';
import { getCurrentActor } from '@/lib/session';
import { PERMISSIONS } from '@/modules/platform/access/api';
import { CADRES } from '@/modules/platform/affiliation/api';
import {
  DAY_NAMES,
  getCalendars,
  getDeclaredVacations,
  getHolidays,
  getWorkingPattern,
} from '@/modules/platform/calendar/api';
import { getOrganisationChoices } from '@/modules/platform/organisation/api';

import { ErrorPanel } from '../error-panel';
import { Disclosure, Section } from '../section';

import {
  addDeclaredVacationAction,
  addHolidayAction,
  copyHolidaysAction,
  createCalendarAction,
  setWorkingPatternAction,
} from './actions';

export const dynamic = 'force-dynamic';


export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const actor = await getCurrentActor();
  if (isErr(actor)) return <ErrorPanel error={actor.error} />;

  const calendars = await getCalendars(actor.data);
  if (isErr(calendars)) return <ErrorPanel error={calendars.error} />;

  const selectedId =
    typeof params.calendar === 'string' && params.calendar !== ''
      ? params.calendar
      : (calendars.data[0]?.id ?? null);
  const selected = calendars.data.find((row) => row.id === selectedId) ?? null;

  const [pattern, holidays, vacations, choices] = await Promise.all([
    selected === null ? null : getWorkingPattern(actor.data, selected.id),
    selected === null ? null : getHolidays(actor.data, selected.id),
    selected === null ? null : getDeclaredVacations(actor.data, selected.id),
    getOrganisationChoices(actor.data),
  ]);

  const canManage = actor.data.permissions.has(PERMISSIONS.CALENDAR_MANAGE);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Nothing else in the system computes working days. Every earned-leave accrual and every leave day count
          resolves through here, so the pattern below is the base every balance is built on.
        </p>
      </div>

      <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-6 py-4 text-sm text-amber-900">
        <p className="font-medium">The working week is an assumption (ASM-02), not policy.</p>
        <p className="mt-1">
          The leave policy never states it. Monday to Saturday with the second and fourth Saturday off gives
          roughly 285 working days a year, which is what the earned-leave divisors were chosen against — 1/30 for
          teaching, 1/11 for non-teaching. Confirming this with HR is the single most important item on the
          assumptions register.
        </p>
      </div>

      <form method="get" className="border-border flex flex-wrap items-end gap-4 rounded-lg border p-4">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">Calendar</span>
          <select
            name="calendar"
            defaultValue={selectedId ?? ''}
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          >
            {calendars.data.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>
                {calendar.name}
                {calendar.isDefault ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="border-input bg-secondary text-secondary-foreground h-9 rounded-md border px-4 text-sm"
        >
          Show
        </button>
      </form>

      {selected === null ? (
        <div className="border-border rounded-lg border border-dashed p-12 text-center text-sm">
          <p className="font-medium">No calendars exist yet.</p>
          <p className="text-muted-foreground mt-1">
            Run <code>pnpm seed</code> to create the configured ones, or add a calendar below.
          </p>
        </div>
      ) : (
        <>
          <Section
            title={`Working pattern — ${selected.name}`}
            description="A rule naming an occurrence beats the general rule for that weekday, which is how alternate Saturdays are expressed."
          >
            {pattern !== null && !isErr(pattern) && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase">
                    <tr>
                      <th className="px-3 py-2 font-medium">Day</th>
                      <th className="px-3 py-2 font-medium">Occurrence</th>
                      <th className="px-3 py-2 font-medium">Working</th>
                      <th className="px-3 py-2 font-medium">Half day</th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {pattern.data.map((rule, index) => (
                      <tr key={`${rule.dayOfWeek}-${rule.weekOfMonth ?? 'all'}-${index}`}>
                        <td className="px-3 py-2 font-medium">{DAY_NAMES[rule.dayOfWeek]}</td>
                        <td className="text-muted-foreground px-3 py-2">
                          {rule.weekOfMonth === null ? 'every week' : `${ordinal(rule.weekOfMonth)} of the month`}
                        </td>
                        <td className="px-3 py-2">
                          {rule.isWorking ? (
                            <span className="text-green-700">working</span>
                          ) : (
                            <span className="text-muted-foreground">off</span>
                          )}
                        </td>
                        <td className="text-muted-foreground px-3 py-2">{rule.isHalfDay ? 'half day' : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {canManage && (
              <div className="mt-4">
                <Disclosure summary="Set a pattern rule">
                  <p className="text-muted-foreground mb-4 text-xs">
                    Saving replaces the whole pattern with the seven weekday rules plus whichever occurrence
                    exceptions you tick. A rule left behind from a previous pattern is a weekly off nobody put
                    there.
                  </p>
                  <ActionForm action={setWorkingPatternAction} submitLabel="Replace pattern">
                    <input type="hidden" name="calendarId" value={selected.id} />
                    <fieldset className="border-border rounded-md border p-4">
                      <legend className="text-muted-foreground px-1 text-xs uppercase">Weekly pattern</legend>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {DAY_NAMES.map((name, index) => (
                          <label key={name} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              name="working"
                              value={index}
                              defaultChecked={index !== 0}
                            />
                            {name} is a working day
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <fieldset className="border-border rounded-md border p-4">
                      <legend className="text-muted-foreground px-1 text-xs uppercase">
                        Saturdays that are off
                      </legend>
                      <div className="flex flex-wrap gap-4">
                        {[1, 2, 3, 4, 5].map((occurrence) => (
                          <label key={occurrence} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              name="saturdayOff"
                              value={occurrence}
                              defaultChecked={occurrence === 2 || occurrence === 4}
                            />
                            {ordinal(occurrence)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  </ActionForm>
                </Disclosure>
              </div>
            )}
          </Section>

          <Section
            title={`Holidays — ${selected.year}`}
            description="A holiday inside a leave period is excluded from casual leave and included in earned leave. That difference is the most important behaviour in the system."
          >
            {holidays !== null && !isErr(holidays) && (
              <>
                {holidays.data.length === 0 ? (
                  <p className="text-muted-foreground text-sm">None recorded.</p>
                ) : (
                  <ul className="divide-border divide-y text-sm">
                    {holidays.data.map((holiday) => (
                      <li key={holiday.id} className="flex flex-wrap items-center gap-3 py-2">
                        <span className="w-28 font-mono text-xs">
                          {holiday.date.toISOString().slice(0, 10)}
                        </span>
                        <span className="font-medium">{holiday.name}</span>
                        <span className="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5 text-xs">
                          {humanise(holiday.type)}
                        </span>
                        {holiday.isOptional && (
                          <span className="text-muted-foreground text-xs">optional — not a closure</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-muted-foreground mt-3 text-xs">
                  {holidays.data.length} holidays. Lunar festivals move each year, so a copied calendar is a
                  starting point HR corrects, not a finished one.
                </p>
              </>
            )}

            {canManage && (
              <div className="mt-4 space-y-2">
                <Disclosure summary="Add a holiday">
                  <ActionForm action={addHolidayAction} submitLabel="Add holiday">
                    <input type="hidden" name="calendarId" value={selected.id} />
                    <div className="grid gap-4 sm:grid-cols-4">
                      <Field label="Date" htmlFor="holidayDate">
                        <TextInput id="holidayDate" name="date" type="date" required />
                      </Field>
                      <Field label="Name" htmlFor="holidayName" className="sm:col-span-2">
                        <TextInput id="holidayName" name="name" required maxLength={120} />
                      </Field>
                      <Field label="Type" htmlFor="holidayType">
                        <EnumSelect
                          id="holidayType"
                          name="type"
                          options={['NATIONAL', 'FESTIVAL', 'DECLARED', 'RESTRICTED']}
                          defaultValue="FESTIVAL"
                        />
                      </Field>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="isOptional" />
                      Optional (restricted) — an entitlement to choose, not a closure
                    </label>
                  </ActionForm>
                </Disclosure>

                <Disclosure summary="Copy holidays from another year">
                  <p className="text-muted-foreground mb-4 text-xs">
                    Dates shift by whole years. Right for Republic Day and Christmas; wrong for Diwali and Holi,
                    which move. Correct those afterwards.
                  </p>
                  <ActionForm action={copyHolidaysAction} submitLabel="Copy holidays">
                    <input type="hidden" name="toCalendarId" value={selected.id} />
                    <Field label="Copy from" htmlFor="fromCalendarId">
                      <select
                        id="fromCalendarId"
                        name="fromCalendarId"
                        required
                        className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                      >
                        {calendars.data
                          .filter((row) => row.id !== selected.id)
                          .map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.name}
                            </option>
                          ))}
                      </select>
                    </Field>
                  </ActionForm>
                </Disclosure>
              </div>
            )}
          </Section>

          <Section
            title="Declared vacations"
            description="Summer Vacation leave may only be taken inside one of these windows, and only by the cadres it applies to."
          >
            {vacations !== null && !isErr(vacations) && (
              <>
                {vacations.data.length === 0 ? (
                  <p className="text-muted-foreground text-sm">None recorded.</p>
                ) : (
                  <ul className="divide-border divide-y text-sm">
                    {vacations.data.map((vacation) => (
                      <li key={vacation.id} className="flex flex-wrap items-center gap-3 py-2">
                        <span className="font-medium">{vacation.name}</span>
                        <span className="text-muted-foreground font-mono text-xs">
                          {vacation.startDate.toISOString().slice(0, 10)} →{' '}
                          {vacation.endDate.toISOString().slice(0, 10)}
                        </span>
                        <span className="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5 text-xs">
                          {vacation.appliesToCadre.length === 0
                            ? 'all cadres'
                            : vacation.appliesToCadre.map(humanise).join(', ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {canManage && (
              <div className="mt-4">
                <Disclosure summary="Add a declared vacation">
                  <ActionForm action={addDeclaredVacationAction} submitLabel="Add vacation">
                    <input type="hidden" name="calendarId" value={selected.id} />
                    <div className="grid gap-4 sm:grid-cols-4">
                      <Field label="Name" htmlFor="vacationName">
                        <TextInput id="vacationName" name="name" required maxLength={120} />
                      </Field>
                      <Field label="From" htmlFor="vacationFrom">
                        <TextInput id="vacationFrom" name="startDate" type="date" required />
                      </Field>
                      <Field label="To" htmlFor="vacationTo">
                        <TextInput id="vacationTo" name="endDate" type="date" required />
                      </Field>
                      <Field label="Applies to" htmlFor="vacationCadre" hint="Blank means every cadre">
                        <select
                          id="vacationCadre"
                          name="appliesToCadre"
                          defaultValue="TEACHING"
                          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                        >
                          <option value="">All cadres</option>
                          {CADRES.map((cadre) => (
                            <option key={cadre} value={cadre}>
                              {humanise(cadre)}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </div>
                  </ActionForm>
                </Disclosure>
              </div>
            )}
          </Section>
        </>
      )}

      {canManage && !isErr(choices) && (
        <Section title="Add a calendar">
          <ActionForm action={createCalendarAction} submitLabel="Create calendar">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Name" htmlFor="calendarName">
                <TextInput id="calendarName" name="name" required maxLength={120} />
              </Field>
              <Field label="Year" htmlFor="calendarYear">
                <TextInput
                  id="calendarYear"
                  name="year"
                  type="number"
                  min={2000}
                  max={2100}
                  required
                  defaultValue={new Date().getUTCFullYear()}
                />
              </Field>
              <Field
                label="Org unit"
                htmlFor="calendarOrgUnit"
                hint="A unit-level calendar overrides the entity default for that unit and everything beneath it"
              >
                <select
                  id="calendarOrgUnit"
                  name="orgUnitId"
                  defaultValue=""
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                >
                  <option value="">(none — entity-wide)</option>
                  {choices.data.orgUnits.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Location" htmlFor="calendarLocation">
                <select
                  id="calendarLocation"
                  name="locationId"
                  defaultValue=""
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                >
                  <option value="">(none)</option>
                  {choices.data.locations.map((location) => (
                    <option key={location.id} value={location.id}>
                      {location.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Legal entity" htmlFor="calendarEntity">
                <select
                  id="calendarEntity"
                  name="legalEntityId"
                  defaultValue={choices.data.legalEntities[0]?.id ?? ''}
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                >
                  <option value="">(none)</option>
                  {choices.data.legalEntities.map((entity) => (
                    <option key={entity.id} value={entity.id}>
                      {entity.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Default?" htmlFor="calendarDefault">
                <label className="flex h-9 items-center gap-2 text-sm">
                  <input id="calendarDefault" name="isDefault" type="checkbox" />
                  The fallback for this entity and year
                </label>
              </Field>
            </div>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}

function ordinal(value: number): string {
  const suffix = value === 1 ? 'st' : value === 2 ? 'nd' : value === 3 ? 'rd' : 'th';
  return `${value}${suffix}`;
}
