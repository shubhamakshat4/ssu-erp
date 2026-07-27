/**
 * platform/calendar — Working patterns, holidays, working-day calculation
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * **Nothing anywhere else may compute working days.** Every earned-leave
 * accrual, every day count on a leave application and every year-end
 * calculation resolves here. A second implementation elsewhere would not be a
 * duplication — it would be a second, silently different answer.
 */
export {
  addDeclaredVacation,
  addHolidays,
  copyHolidaysFromYear,
  countCalendarDays,
  countWorkingDays,
  createCalendar,
  describeWorkingDays,
  getCalendars,
  getDeclaredVacations,
  getHolidays,
  getHolidaysBetween,
  getWorkingPattern,
  isInDeclaredVacation,
  isWorkingDay,
  removeHoliday,
  resolveCalendar,
  setWorkingPattern,
  type AddDeclaredVacationInput,
  type AddHolidaysInput,
  type CalendarView,
  type CreateCalendarInput,
  type DeclaredVacationView,
  type HolidayView,
  type ResolvedCalendarView,
} from '@/modules/platform/calendar/application/calendar.service';

export {
  describeSource,
  resolveCalendarFrom,
  type CalendarCandidate,
  type CalendarSource,
  type ResolvedCalendar,
} from '@/modules/platform/calendar/domain/resolution';

export {
  DAY_NAMES,
  DEFAULT_WORKING_PATTERN,
  countCalendarDays as countCalendarDaysBetween,
  describeRange,
  eachDay,
  isInVacationWindow,
  monthBounds,
  weekOfMonth,
  yearBounds,
  type DayClassification,
  type DayKind,
  type DayOfWeek,
  type HolidayEntry,
  type WorkingDayBreakdown,
  type WorkingPatternRule,
} from '@/modules/platform/calendar/domain/working-days';
