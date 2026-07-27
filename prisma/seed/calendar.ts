/**
 * Calendar configuration.
 *
 * The working pattern is ASM-02 — Monday to Saturday, Sunday off, second and
 * fourth Saturday off — and it is the single most important assumption in the
 * system to confirm with HR. Every earned-leave balance depends on the
 * working-day base being right.
 *
 * Holidays are a realistic Odisha list. Fixed-date holidays (Republic Day,
 * Independence Day, Gandhi Jayanti, Christmas, Utkal Divas) are correct for any
 * year. Lunar ones (Holi, Raja, Ganesh Chaturthi, Nuakhai, Durga Puja, Diwali,
 * Kartik Purnima, Good Friday) move, and the dates below are the actual 2026
 * and 2027 dates rather than a formula — a wrong Diwali is noticed by everybody
 * on the day.
 *
 * RELEASE-1-DEMO-DATA.md §2 asks for a holiday falling inside a demo leave
 * period so the casual-versus-earned holiday rule can be shown side by side.
 * Republic Day, 26 January, sits mid-week in both years and serves that.
 */
import type { PrismaClient } from '@prisma/client';

import { DEFAULT_WORKING_PATTERN } from '../../src/modules/platform/calendar/api';

type HolidaySeed = { date: string; name: string; type: 'NATIONAL' | 'FESTIVAL' | 'DECLARED' | 'RESTRICTED' };

const HOLIDAYS_2026: HolidaySeed[] = [
  { date: '2026-01-26', name: 'Republic Day', type: 'NATIONAL' },
  { date: '2026-03-04', name: 'Holi', type: 'FESTIVAL' },
  { date: '2026-04-01', name: 'Utkal Divas', type: 'DECLARED' },
  { date: '2026-04-03', name: 'Good Friday', type: 'FESTIVAL' },
  { date: '2026-06-15', name: 'Raja Sankranti', type: 'FESTIVAL' },
  { date: '2026-08-15', name: 'Independence Day', type: 'NATIONAL' },
  { date: '2026-09-14', name: 'Ganesh Chaturthi', type: 'FESTIVAL' },
  { date: '2026-09-26', name: 'Nuakhai', type: 'FESTIVAL' },
  { date: '2026-10-02', name: 'Gandhi Jayanti', type: 'NATIONAL' },
  { date: '2026-10-19', name: 'Durga Puja — Maha Saptami', type: 'FESTIVAL' },
  { date: '2026-10-20', name: 'Durga Puja — Maha Ashtami', type: 'FESTIVAL' },
  { date: '2026-10-21', name: 'Durga Puja — Maha Navami', type: 'FESTIVAL' },
  { date: '2026-10-22', name: 'Vijaya Dashami', type: 'FESTIVAL' },
  { date: '2026-11-08', name: 'Diwali', type: 'FESTIVAL' },
  { date: '2026-11-24', name: 'Kartik Purnima', type: 'FESTIVAL' },
  { date: '2026-12-25', name: 'Christmas Day', type: 'NATIONAL' },
];

const HOLIDAYS_2027: HolidaySeed[] = [
  { date: '2027-01-26', name: 'Republic Day', type: 'NATIONAL' },
  { date: '2027-03-22', name: 'Holi', type: 'FESTIVAL' },
  { date: '2027-03-26', name: 'Good Friday', type: 'FESTIVAL' },
  { date: '2027-04-01', name: 'Utkal Divas', type: 'DECLARED' },
  { date: '2027-06-15', name: 'Raja Sankranti', type: 'FESTIVAL' },
  { date: '2027-08-15', name: 'Independence Day', type: 'NATIONAL' },
  { date: '2027-09-04', name: 'Ganesh Chaturthi', type: 'FESTIVAL' },
  { date: '2027-09-15', name: 'Nuakhai', type: 'FESTIVAL' },
  { date: '2027-10-02', name: 'Gandhi Jayanti', type: 'NATIONAL' },
  { date: '2027-10-08', name: 'Durga Puja — Maha Saptami', type: 'FESTIVAL' },
  { date: '2027-10-09', name: 'Durga Puja — Maha Ashtami', type: 'FESTIVAL' },
  { date: '2027-10-10', name: 'Durga Puja — Maha Navami', type: 'FESTIVAL' },
  { date: '2027-10-11', name: 'Vijaya Dashami', type: 'FESTIVAL' },
  { date: '2027-10-29', name: 'Diwali', type: 'FESTIVAL' },
  { date: '2027-11-13', name: 'Kartik Purnima', type: 'FESTIVAL' },
  { date: '2027-12-25', name: 'Christmas Day', type: 'NATIONAL' },
];

/** A two-week declared window. Summer Vacation leave may only be taken inside it. */
const VACATIONS = [
  { year: 2026, name: 'Summer Vacation 2026', startDate: '2026-05-11', endDate: '2026-05-24' },
  { year: 2027, name: 'Summer Vacation 2027', startDate: '2027-05-10', endDate: '2027-05-23' },
];

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export async function seedCalendars(db: PrismaClient): Promise<void> {
  const entity = await db.legalEntity.findFirst({ where: { code: 'SSU', deletedAt: null } });
  if (entity === null) {
    console.log('  no legal entity yet — skipping calendars');
    return;
  }

  for (const [year, holidays] of [
    [2026, HOLIDAYS_2026],
    [2027, HOLIDAYS_2027],
  ] as const) {
    const existing = await db.calendar.findFirst({
      where: { year, legalEntityId: entity.id, isDefault: true, deletedAt: null },
    });

    const calendar =
      existing ??
      (await db.calendar.create({
        data: {
          name: `Sri Sri University — ${year}`,
          year,
          legalEntityId: entity.id,
          isDefault: true,
          status: 'ACTIVE',
        },
      }));

    // The pattern is replaced on every run so a corrected ASM-02 takes effect.
    await db.calendarWorkingPattern.deleteMany({ where: { calendarId: calendar.id } });
    await db.calendarWorkingPattern.createMany({
      data: DEFAULT_WORKING_PATTERN.map((rule) => ({ ...rule, calendarId: calendar.id })),
    });

    const added = await db.holiday.createMany({
      data: holidays.map((holiday) => ({
        calendarId: calendar.id,
        date: day(holiday.date),
        name: holiday.name,
        type: holiday.type,
        isOptional: false,
      })),
      skipDuplicates: true,
    });

    const vacation = VACATIONS.find((row) => row.year === year);
    if (vacation !== undefined) {
      const already = await db.declaredVacation.findFirst({
        where: { calendarId: calendar.id, name: vacation.name, deletedAt: null },
      });
      if (already === null) {
        await db.declaredVacation.create({
          data: {
            calendarId: calendar.id,
            name: vacation.name,
            startDate: day(vacation.startDate),
            endDate: day(vacation.endDate),
            // Teaching only. Non-teaching staff do not receive summer vacation,
            // which is exactly why their earned-leave accrual differs (ASM-02).
            appliesToCadre: ['TEACHING'],
          },
        });
      }
    }

    console.log(
      `  calendar ${year}: Mon–Sat working, Sunday and 2nd/4th Saturday off (ASM-02), ${holidays.length} holidays (${added.count} new), 1 declared vacation`,
    );
  }
}
