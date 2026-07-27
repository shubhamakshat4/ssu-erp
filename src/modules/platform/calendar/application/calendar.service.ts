import { toCalendarDay } from '@/lib/effective-dating';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction } from '@/lib/unit-of-work';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { getAffiliation, resolveAssignmentAsOf, type Cadre } from '@/modules/platform/affiliation/api';
import { fieldsOnCreate, recordAudit, type AuditEntry } from '@/modules/platform/audit/api';
import {
  describeSource,
  resolveCalendarChain,
  type CalendarCandidate,
  type ResolvedCalendar,
} from '@/modules/platform/calendar/domain/resolution';
import {
  DEFAULT_WORKING_PATTERN,
  countCalendarDays as countCalendarDaysPure,
  describeRange,
  isInVacationWindow,
  type HolidayEntry,
  type WorkingDayBreakdown,
  type WorkingPatternRule,
} from '@/modules/platform/calendar/domain/working-days';
import {
  findCalendarById,
  findCandidateCalendars,
  insertCalendar,
  insertDeclaredVacation,
  insertHolidays,
  listCalendars,
  listDeclaredVacations,
  listHolidays,
  listWorkingPatterns,
  replaceWorkingPattern,
  softDeleteHoliday,
} from '@/modules/platform/calendar/infrastructure/calendar.repository';
import { getAncestorUnitIds } from '@/modules/platform/organisation/api';

const ENTITY_CALENDAR = 'calendar';
const ENTITY_HOLIDAY = 'holiday';
const ENTITY_VACATION = 'declared_vacation';

export interface CalendarView {
  readonly id: string;
  readonly name: string;
  readonly year: number;
  readonly legalEntityId: string | null;
  readonly locationId: string | null;
  readonly orgUnitId: string | null;
  readonly isDefault: boolean;
  readonly status: 'ACTIVE' | 'INACTIVE';
}

export interface ResolvedCalendarView extends CalendarView {
  /** Why this calendar governs, in plain language. */
  readonly resolvedBy: string;
}

export interface HolidayView {
  readonly id: string;
  readonly date: Date;
  readonly name: string;
  readonly type: 'NATIONAL' | 'FESTIVAL' | 'DECLARED' | 'RESTRICTED';
  readonly isOptional: boolean;
}

export interface DeclaredVacationView {
  readonly id: string;
  readonly name: string;
  readonly startDate: Date;
  readonly endDate: Date;
  readonly appliesToCadre: readonly Cadre[];
}

type CalendarRow = NonNullable<Awaited<ReturnType<typeof findCalendarById>>>;

function toView(row: CalendarRow): CalendarView {
  return {
    id: row.id,
    name: row.name,
    year: row.year,
    legalEntityId: row.legalEntityId,
    locationId: row.locationId,
    orgUnitId: row.orgUnitId,
    isDefault: row.isDefault,
    status: row.status,
  };
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/**
 * The calendar that governs an affiliation on a date.
 *
 * Resolution is per *date*, not per affiliation, because a calendar is
 * year-scoped: a leave period spanning new year is governed by two different
 * calendars, and the day count must reflect that.
 */
export async function resolveCalendar(
  actor: Actor,
  affiliationId: string,
  date: Date = new Date(),
): Promise<Result<ResolvedCalendarView>> {
  const resolved = await resolveInternal(actor, affiliationId, date);
  if (isErr(resolved)) return resolved;

  return ok({
    id: resolved.data.calendar.id,
    name: resolved.data.calendar.name,
    year: resolved.data.calendar.year,
    legalEntityId: resolved.data.calendar.legalEntityId,
    locationId: resolved.data.calendar.locationId,
    orgUnitId: resolved.data.calendar.orgUnitId,
    isDefault: resolved.data.calendar.isDefault,
    status: 'ACTIVE',
    resolvedBy: describeSource(resolved.data.source),
  });
}

interface AffiliationContext {
  readonly orgUnitChain: readonly string[];
  readonly locationId: string | null;
  readonly legalEntityId: string | null;
  readonly cadre: Cadre;
}

async function contextFor(
  actor: Actor,
  affiliationId: string,
  date: Date,
): Promise<Result<AffiliationContext>> {
  const affiliation = await getAffiliation(actor, affiliationId);
  if (isErr(affiliation)) return affiliation;

  const assignment = await resolveAssignmentAsOf(actor, affiliationId, date);
  const orgUnitId = isErr(assignment) ? null : assignment.data.orgUnitId;
  const locationId = isErr(assignment) ? null : assignment.data.locationId;

  // The unit itself, then its ancestors nearest-first.
  let orgUnitChain: readonly string[] = [];
  if (orgUnitId !== null) {
    const ancestors = await getAncestorUnitIds(actor, orgUnitId);
    orgUnitChain = [orgUnitId, ...(isErr(ancestors) ? [] : ancestors.data)];
  }

  return ok({
    orgUnitChain,
    locationId,
    legalEntityId: affiliation.data.legalEntityId,
    cadre: affiliation.data.cadre,
  });
}

async function resolveChainInternal(
  actor: Actor,
  affiliationId: string,
  date: Date,
): Promise<Result<readonly ResolvedCalendar[]>> {
  const context = await contextFor(actor, affiliationId, date);
  if (isErr(context)) return context;

  const year = toCalendarDay(date).getUTCFullYear();
  const candidates = (await findCandidateCalendars(
    year,
    context.data.orgUnitChain,
    context.data.locationId,
    context.data.legalEntityId,
  )) as CalendarCandidate[];

  const chain = resolveCalendarChain(candidates, context.data);
  if (chain.length === 0) {
    return err(
      ERROR_CODES.CONFIGURATION_MISSING,
      `No calendar is configured for ${year}. Leave cannot be calculated until one exists.`,
      [{ message: `add a calendar for ${year} and mark it the default` }],
    );
  }

  return ok(chain);
}

async function resolveInternal(
  actor: Actor,
  affiliationId: string,
  date: Date,
): Promise<Result<ResolvedCalendar>> {
  const chain = await resolveChainInternal(actor, affiliationId, date);
  if (isErr(chain)) return chain;

  const governing = chain.data[0];
  if (governing === undefined) {
    return err(ERROR_CODES.CONFIGURATION_MISSING, 'No calendar is configured for that year.');
  }
  return ok(governing);
}

/**
 * Working pattern from the governing calendar; holidays from the whole chain.
 *
 * A department that overrides the calendar to work a five-day week has not
 * stopped observing Republic Day. Taking holidays from the winner alone would
 * mean that creating a unit calendar silently deletes every national holiday
 * for that unit — found out when somebody is marked absent on Independence Day.
 */
async function rulesAndHolidays(
  chain: readonly ResolvedCalendar[],
  from: Date,
  to: Date,
): Promise<{ rules: readonly WorkingPatternRule[]; holidays: readonly HolidayEntry[] }> {
  const governing = chain[0];
  if (governing === undefined) return { rules: DEFAULT_WORKING_PATTERN, holidays: [] };

  const patterns = await listWorkingPatterns(governing.calendar.id);
  const perCalendar = await Promise.all(chain.map((entry) => listHolidays(entry.calendar.id, from, to)));

  // Deduplicated by date and name, so an entity holiday also entered on a unit
  // calendar is not counted twice.
  const merged = new Map<string, HolidayEntry>();
  for (const holidays of perCalendar) {
    for (const holiday of holidays) {
      merged.set(`${holiday.date.toISOString().slice(0, 10)}|${holiday.name}`, holiday);
    }
  }

  return {
    // A calendar with no pattern rows falls back to ASM-02 rather than treating
    // every day as working, which would silently double every accrual.
    rules: patterns.length === 0 ? DEFAULT_WORKING_PATTERN : patterns,
    holidays: [...merged.values()],
  };
}

// ---------------------------------------------------------------------------
// The exported calculation surface
// ---------------------------------------------------------------------------

export async function isWorkingDay(
  actor: Actor,
  affiliationId: string,
  date: Date,
): Promise<Result<boolean>> {
  const breakdown = await describeWorkingDays(actor, affiliationId, date, date);
  if (isErr(breakdown)) return breakdown;
  return ok(breakdown.data.workingDays > 0);
}

/**
 * Working days between two dates, both included.
 *
 * Fractional by design: a half working day counts 0.5, and leave is recorded to
 * one decimal place (CLAUDE.md §4).
 */
export async function countWorkingDays(
  actor: Actor,
  affiliationId: string,
  from: Date,
  to: Date,
): Promise<Result<number>> {
  const breakdown = await describeWorkingDays(actor, affiliationId, from, to);
  if (isErr(breakdown)) return breakdown;
  return ok(breakdown.data.workingDays);
}

/**
 * The full day-by-day breakdown.
 *
 * This is what a leave application screen needs: not just "four chargeable
 * days" but which days were excluded and why. A range spanning a year boundary
 * is resolved against each year's calendar in turn.
 */
export async function describeWorkingDays(
  actor: Actor,
  affiliationId: string,
  from: Date,
  to: Date,
): Promise<Result<WorkingDayBreakdown>> {
  const start = toCalendarDay(from);
  const end = toCalendarDay(to);
  if (end.getTime() < start.getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'The end date cannot be before the start date.');
  }

  const segments = splitByYear(start, end);
  const parts: WorkingDayBreakdown[] = [];

  for (const segment of segments) {
    const chain = await resolveChainInternal(actor, affiliationId, segment.from);
    if (isErr(chain)) return chain;

    const { rules, holidays } = await rulesAndHolidays(chain.data, segment.from, segment.to);
    parts.push(describeRange(segment.from, segment.to, rules, holidays));
  }

  return ok(mergeBreakdowns(parts));
}

/** Splits a range at year boundaries, because a calendar governs one year. */
function splitByYear(from: Date, to: Date): readonly { from: Date; to: Date }[] {
  const segments: { from: Date; to: Date }[] = [];
  let cursor = from;

  while (cursor.getTime() <= to.getTime()) {
    const yearEnd = new Date(Date.UTC(cursor.getUTCFullYear(), 11, 31));
    const segmentEnd = yearEnd.getTime() < to.getTime() ? yearEnd : to;
    segments.push({ from: cursor, to: segmentEnd });
    cursor = new Date(segmentEnd.getTime() + 86_400_000);
  }

  return segments;
}

function mergeBreakdowns(parts: readonly WorkingDayBreakdown[]): WorkingDayBreakdown {
  return {
    calendarDays: parts.reduce((sum, part) => sum + part.calendarDays, 0),
    workingDays: parts.reduce((sum, part) => sum + part.workingDays, 0),
    fullDays: parts.reduce((sum, part) => sum + part.fullDays, 0),
    halfDays: parts.reduce((sum, part) => sum + part.halfDays, 0),
    weeklyOffs: parts.reduce((sum, part) => sum + part.weeklyOffs, 0),
    holidays: parts.flatMap((part) => part.holidays),
    days: parts.flatMap((part) => part.days),
  };
}

/** The holidays inside a period, named. What a leave screen lists back to the applicant. */
export async function getHolidaysBetween(
  actor: Actor,
  affiliationId: string,
  from: Date,
  to: Date,
): Promise<Result<readonly { date: Date; name: string }[]>> {
  const breakdown = await describeWorkingDays(actor, affiliationId, from, to);
  if (isErr(breakdown)) return breakdown;
  return ok(breakdown.data.holidays);
}

/** Calendar days between two dates, both included. Excludes nothing, ever. */
export function countCalendarDays(from: Date, to: Date): number {
  return countCalendarDaysPure(from, to);
}

/** Whether a date falls in a declared vacation window applying to this affiliation's cadre. */
export async function isInDeclaredVacation(
  actor: Actor,
  affiliationId: string,
  date: Date,
): Promise<Result<boolean>> {
  const context = await contextFor(actor, affiliationId, date);
  if (isErr(context)) return context;

  const resolved = await resolveInternal(actor, affiliationId, date);
  if (isErr(resolved)) return resolved;

  const windows = await listDeclaredVacations(resolved.data.calendar.id);
  return ok(isInVacationWindow(date, windows, context.data.cadre));
}

// ---------------------------------------------------------------------------
// Configuration reads
// ---------------------------------------------------------------------------

export async function getCalendars(actor: Actor, year?: number): Promise<Result<readonly CalendarView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_READ);
  if (isErr(allowed)) return allowed;
  return ok((await listCalendars(year)).map(toView));
}

export async function getWorkingPattern(
  actor: Actor,
  calendarId: string,
): Promise<Result<readonly WorkingPatternRule[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listWorkingPatterns(calendarId);
  return ok(rows.length === 0 ? DEFAULT_WORKING_PATTERN : rows);
}

export async function getHolidays(actor: Actor, calendarId: string): Promise<Result<readonly HolidayView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_READ);
  if (isErr(allowed)) return allowed;

  return ok(
    (await listHolidays(calendarId)).map((row) => ({
      id: row.id,
      date: row.date,
      name: row.name,
      type: row.type,
      isOptional: row.isOptional,
    })),
  );
}

export async function getDeclaredVacations(
  actor: Actor,
  calendarId: string,
): Promise<Result<readonly DeclaredVacationView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_READ);
  if (isErr(allowed)) return allowed;

  return ok(
    (await listDeclaredVacations(calendarId)).map((row) => ({
      id: row.id,
      name: row.name,
      startDate: row.startDate,
      endDate: row.endDate,
      appliesToCadre: row.appliesToCadre,
    })),
  );
}

// ---------------------------------------------------------------------------
// Configuration mutations
// ---------------------------------------------------------------------------

export interface CreateCalendarInput {
  readonly name: string;
  readonly year: number;
  readonly legalEntityId?: string | null;
  readonly locationId?: string | null;
  readonly orgUnitId?: string | null;
  readonly isDefault?: boolean;
  /** Omitted means the ASM-02 default pattern. */
  readonly workingPattern?: readonly WorkingPatternRule[];
}

export async function createCalendar(actor: Actor, input: CreateCalendarInput): Promise<Result<CalendarView>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_MANAGE);
  if (isErr(allowed)) return allowed;

  if (input.name.trim().length === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A name is required.', [{ field: 'name', message: 'is required' }]);
  }
  if (input.year < 2000 || input.year > 2100) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'That year does not look right.', [
      { field: 'year', message: 'must be between 2000 and 2100' },
    ]);
  }

  return withTransaction(async (tx) => {
    const row = await insertCalendar(
      {
        name: input.name.trim(),
        year: input.year,
        legalEntityId: input.legalEntityId ?? null,
        locationId: input.locationId ?? null,
        orgUnitId: input.orgUnitId ?? null,
        isDefault: input.isDefault ?? false,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await replaceWorkingPattern(
      row.id,
      input.workingPattern ?? DEFAULT_WORKING_PATTERN,
      actor.userAccountId,
      tx,
    );

    await recordAudit(
      actor,
      [{ entityType: ENTITY_CALENDAR, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );

    return ok(toView(row));
  });
}

export async function setWorkingPattern(
  actor: Actor,
  calendarId: string,
  rules: readonly WorkingPatternRule[],
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_MANAGE);
  if (isErr(allowed)) return allowed;

  for (const rule of rules) {
    if (rule.dayOfWeek < 0 || rule.dayOfWeek > 6) {
      return err(ERROR_CODES.VALIDATION_FAILED, 'A day of week must be between 0 and 6.');
    }
    if (rule.weekOfMonth !== null && (rule.weekOfMonth < 1 || rule.weekOfMonth > 5)) {
      return err(ERROR_CODES.VALIDATION_FAILED, 'A week of month must be between 1 and 5.');
    }
  }

  return withTransaction(async (tx) => {
    const calendar = await findCalendarById(calendarId, tx);
    if (calendar === null) return err(ERROR_CODES.NOT_FOUND, 'No such calendar.');

    await replaceWorkingPattern(calendarId, rules, actor.userAccountId, tx);
    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_CALENDAR,
          entityId: calendarId,
          action: 'UPDATE',
          changedFields: { workingPattern: { old: null, new: `${rules.length} rules` } },
        },
      ],
      tx,
    );
    return ok(undefined);
  });
}

export interface AddHolidaysInput {
  readonly calendarId: string;
  readonly holidays: readonly {
    date: Date;
    name: string;
    type?: 'NATIONAL' | 'FESTIVAL' | 'DECLARED' | 'RESTRICTED';
    isOptional?: boolean;
  }[];
}

export async function addHolidays(actor: Actor, input: AddHolidaysInput): Promise<Result<number>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const calendar = await findCalendarById(input.calendarId, tx);
    if (calendar === null) return err(ERROR_CODES.NOT_FOUND, 'No such calendar.');

    const outsideYear = input.holidays.filter(
      (holiday) => toCalendarDay(holiday.date).getUTCFullYear() !== calendar.year,
    );
    if (outsideYear.length > 0) {
      return err(
        ERROR_CODES.VALIDATION_FAILED,
        `This calendar covers ${calendar.year}; ${outsideYear.length} of those dates fall outside it.`,
        outsideYear.slice(0, 5).map((holiday) => ({
          message: `${holiday.name} on ${toCalendarDay(holiday.date).toISOString().slice(0, 10)}`,
        })),
      );
    }

    const count = await insertHolidays(
      input.calendarId,
      input.holidays.map((holiday) => ({
        date: toCalendarDay(holiday.date),
        name: holiday.name.trim(),
        type: holiday.type ?? 'FESTIVAL',
        isOptional: holiday.isOptional ?? false,
      })),
      actor.userAccountId,
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_CALENDAR,
          entityId: input.calendarId,
          action: 'UPDATE',
          changedFields: { holidays: { old: null, new: `${count} added` } },
        },
      ],
      tx,
    );

    return ok(count);
  });
}

/**
 * Copies a year's holidays forward.
 *
 * Dates are shifted by whole years, which is right for fixed-date holidays
 * (Republic Day, Independence Day) and wrong for lunar ones (Diwali, Holi).
 * The result is a starting point HR corrects, not a finished calendar — which
 * is why the count is returned and the screen says so.
 */
export async function copyHolidaysFromYear(
  actor: Actor,
  fromCalendarId: string,
  toCalendarId: string,
): Promise<Result<number>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const [source, target] = await Promise.all([
      findCalendarById(fromCalendarId, tx),
      findCalendarById(toCalendarId, tx),
    ]);
    if (source === null || target === null) return err(ERROR_CODES.NOT_FOUND, 'No such calendar.');
    if (source.year === target.year) {
      return err(ERROR_CODES.VALIDATION_FAILED, 'Choose two different years.');
    }

    const shift = target.year - source.year;
    const existing = await listHolidays(fromCalendarId, undefined, undefined, tx);

    const count = await insertHolidays(
      toCalendarId,
      existing.map((holiday) => {
        const date = toCalendarDay(holiday.date);
        return {
          date: new Date(Date.UTC(date.getUTCFullYear() + shift, date.getUTCMonth(), date.getUTCDate())),
          name: holiday.name,
          type: holiday.type,
          isOptional: holiday.isOptional,
        };
      }),
      actor.userAccountId,
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_CALENDAR,
          entityId: toCalendarId,
          action: 'UPDATE',
          changedFields: { holidays: { old: null, new: `${count} copied from ${source.year}` } },
        },
      ],
      tx,
    );

    return ok(count);
  });
}

export async function removeHoliday(actor: Actor, holidayId: string): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    await softDeleteHoliday(holidayId, actor.userAccountId, tx);
    await recordAudit(
      actor,
      [{ entityType: ENTITY_HOLIDAY, entityId: holidayId, action: 'DELETE', changedFields: null }],
      tx,
    );
    return ok(undefined);
  });
}

export interface AddDeclaredVacationInput {
  readonly calendarId: string;
  readonly name: string;
  readonly startDate: Date;
  readonly endDate: Date;
  readonly appliesToCadre?: readonly Cadre[];
}

export async function addDeclaredVacation(
  actor: Actor,
  input: AddDeclaredVacationInput,
): Promise<Result<string>> {
  const allowed = requirePermission(actor, PERMISSIONS.CALENDAR_MANAGE);
  if (isErr(allowed)) return allowed;

  if (toCalendarDay(input.endDate).getTime() < toCalendarDay(input.startDate).getTime()) {
    return err(ERROR_CODES.PERIOD_INVALID, 'A vacation cannot end before it begins.', [
      { field: 'endDate', message: 'must be on or after the start date' },
    ]);
  }

  return withTransaction(async (tx) => {
    const calendar = await findCalendarById(input.calendarId, tx);
    if (calendar === null) return err(ERROR_CODES.NOT_FOUND, 'No such calendar.');

    const row = await insertDeclaredVacation(
      {
        calendarId: input.calendarId,
        name: input.name.trim(),
        startDate: toCalendarDay(input.startDate),
        endDate: toCalendarDay(input.endDate),
        appliesToCadre: [...(input.appliesToCadre ?? [])],
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    const entries: AuditEntry[] = [
      { entityType: ENTITY_VACATION, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) },
    ];
    await recordAudit(actor, entries, tx);

    return ok(row.id);
  });
}
