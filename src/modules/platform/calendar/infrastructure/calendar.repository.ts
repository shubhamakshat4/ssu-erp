import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function findCalendarById(id: string, tx?: Tx) {
  return handle(tx).calendar.findFirst({ where: { id, deletedAt: null } });
}

export async function listCalendars(year?: number, tx?: Tx) {
  return handle(tx).calendar.findMany({
    where: { deletedAt: null, ...(year === undefined ? {} : { year }) },
    orderBy: [{ year: 'desc' }, { name: 'asc' }],
  });
}

/**
 * Every candidate calendar for a year, in one query.
 *
 * Resolution picks among these in memory rather than issuing a query per
 * fallback step, because `isWorkingDay` is called once per day of a leave
 * period and three round trips per day would be untenable.
 */
export async function findCandidateCalendars(
  year: number,
  orgUnitIds: readonly string[],
  locationId: string | null,
  legalEntityId: string | null,
  tx?: Tx,
) {
  const or: Prisma.CalendarWhereInput[] = [{ isDefault: true }];
  if (orgUnitIds.length > 0) or.push({ orgUnitId: { in: [...orgUnitIds] } });
  if (locationId !== null) or.push({ locationId });
  if (legalEntityId !== null) or.push({ legalEntityId, isDefault: true });

  return handle(tx).calendar.findMany({
    where: { year, status: 'ACTIVE', deletedAt: null, OR: or },
  });
}

export async function listWorkingPatterns(calendarId: string, tx?: Tx) {
  return handle(tx).calendarWorkingPattern.findMany({
    where: { calendarId, deletedAt: null },
    orderBy: [{ dayOfWeek: 'asc' }, { weekOfMonth: 'asc' }],
  });
}

export async function listHolidays(calendarId: string, from?: Date, to?: Date, tx?: Tx) {
  return handle(tx).holiday.findMany({
    where: {
      calendarId,
      deletedAt: null,
      ...(from !== undefined && to !== undefined ? { date: { gte: from, lte: to } } : {}),
    },
    orderBy: { date: 'asc' },
  });
}

export async function listDeclaredVacations(calendarId: string, tx?: Tx) {
  return handle(tx).declaredVacation.findMany({
    where: { calendarId, deletedAt: null },
    orderBy: { startDate: 'asc' },
  });
}

export async function insertCalendar(data: Prisma.CalendarUncheckedCreateInput, tx?: Tx) {
  return handle(tx).calendar.create({ data });
}

export async function replaceWorkingPattern(
  calendarId: string,
  rules: readonly { dayOfWeek: number; isWorking: boolean; isHalfDay: boolean; weekOfMonth: number | null }[],
  createdBy: string | null,
  tx?: Tx,
) {
  const db = handle(tx);
  // Replaced wholesale rather than merged: a rule silently left behind from a
  // previous pattern is a weekly off nobody put there.
  await db.calendarWorkingPattern.deleteMany({ where: { calendarId } });
  if (rules.length === 0) return;
  await db.calendarWorkingPattern.createMany({
    data: rules.map((rule) => ({ ...rule, calendarId, createdBy, updatedBy: createdBy })),
  });
}

export async function insertHolidays(
  calendarId: string,
  holidays: readonly { date: Date; name: string; type: Prisma.HolidayCreateManyInput['type']; isOptional: boolean }[],
  createdBy: string | null,
  tx?: Tx,
) {
  if (holidays.length === 0) return 0;
  const result = await handle(tx).holiday.createMany({
    data: holidays.map((holiday) => ({ ...holiday, calendarId, createdBy, updatedBy: createdBy })),
    // A holiday that already exists is not an error when bulk-loading a year.
    skipDuplicates: true,
  });
  return result.count;
}

export async function insertDeclaredVacation(data: Prisma.DeclaredVacationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).declaredVacation.create({ data });
}

export async function softDeleteHoliday(id: string, updatedBy: string | null, tx?: Tx) {
  return handle(tx).holiday.update({ where: { id }, data: { deletedAt: new Date(), updatedBy } });
}
