/**
 * Effective dating (CLAUDE.md §4).
 *
 * Anything that changes over time and must resolve historically carries:
 *   effective_from  DATE NOT NULL
 *   effective_to    DATE NULL     -- NULL = currently in effect
 *
 * Three invariants this module exists to hold:
 *   1. Rows for the same subject must not overlap.
 *   2. Closing a period sets `effective_to`. It never edits the old row's values.
 *   3. Every read takes an as-of date, defaulting to today.
 *
 * Do not hand-roll any of this per module. Assignment history, employment
 * status, org unit names, addresses and leave configuration all resolve here,
 * and they must all resolve identically.
 *
 * Periods are inclusive of both endpoints and compared at calendar-day
 * granularity: a row effective 2026-01-01 to 2026-01-31 is in effect on
 * 2026-01-31 and not on 2026-02-01.
 */
import { ERROR_CODES, err, ok, type Result } from '@/lib/result';

export interface EffectiveDated {
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
}

/**
 * Reduces a timestamp to its calendar day at UTC midnight.
 *
 * Effective dating is a DATE concern, never a TIMESTAMPTZ one. Comparing raw
 * timestamps makes a period appear to start at 05:30 IST and produces
 * off-by-one-day history, which is precisely the bug this module prevents.
 */
export function toCalendarDay(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

function dayValue(value: Date): number {
  return toCalendarDay(value).getTime();
}

/** True when `date` falls inside the period, endpoints included. An open `effectiveTo` never expires. */
export function isInEffect(period: EffectiveDated, date: Date): boolean {
  const day = dayValue(date);
  if (day < dayValue(period.effectiveFrom)) return false;
  if (period.effectiveTo === null) return true;
  return day <= dayValue(period.effectiveTo);
}

/** True when two periods share at least one calendar day. */
export function periodsOverlap(a: EffectiveDated, b: EffectiveDated): boolean {
  const aFrom = dayValue(a.effectiveFrom);
  const bFrom = dayValue(b.effectiveFrom);
  const aTo = a.effectiveTo === null ? Number.POSITIVE_INFINITY : dayValue(a.effectiveTo);
  const bTo = b.effectiveTo === null ? Number.POSITIVE_INFINITY : dayValue(b.effectiveTo);
  return aFrom <= bTo && bFrom <= aTo;
}

/** True when `effectiveTo` precedes `effectiveFrom`. */
export function isInvertedPeriod(period: EffectiveDated): boolean {
  if (period.effectiveTo === null) return false;
  return dayValue(period.effectiveTo) < dayValue(period.effectiveFrom);
}

/**
 * The single row in effect on `asOf`, or null.
 *
 * Where rows overlap — which validation should have prevented — the latest
 * `effectiveFrom` wins, so a read never returns an arbitrary row.
 */
export function resolveAsOf<T extends EffectiveDated>(rows: readonly T[], asOf: Date = new Date()): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!isInEffect(row, asOf)) continue;
    if (best === null || dayValue(row.effectiveFrom) > dayValue(best.effectiveFrom)) {
      best = row;
    }
  }
  return best;
}

/** Every row in effect on `asOf`, oldest period first. For subjects that legitimately hold several at once. */
export function resolveAllAsOf<T extends EffectiveDated>(rows: readonly T[], asOf: Date = new Date()): readonly T[] {
  return rows
    .filter((row) => isInEffect(row, asOf))
    .sort((a, b) => dayValue(a.effectiveFrom) - dayValue(b.effectiveFrom));
}

export interface OverlapConflict {
  readonly firstIndex: number;
  readonly secondIndex: number;
}

/**
 * Validates a set of periods belonging to one subject.
 *
 * Call this before writing. It is cheaper to reject an overlapping assignment
 * than to explain a historical report that returns two departments for one day.
 */
export function validateNoOverlap(rows: readonly EffectiveDated[]): Result<void> {
  for (const [index, row] of rows.entries()) {
    if (isInvertedPeriod(row)) {
      return err(ERROR_CODES.PERIOD_INVALID, 'A period cannot end before it begins.', [
        { field: `[${index}].effectiveTo`, message: 'must be on or after effectiveFrom' },
      ]);
    }
  }

  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const first = rows[i];
      const second = rows[j];
      if (first === undefined || second === undefined) continue;
      if (periodsOverlap(first, second)) {
        return err(ERROR_CODES.PERIOD_OVERLAP, 'Effective periods for the same subject must not overlap.', [
          { field: `[${i}]`, message: `overlaps the period at index ${j}` },
        ]);
      }
    }
  }

  return ok(undefined);
}

/** Convenience for the common write path: does `candidate` fit alongside rows that already exist? */
export function validateCandidateFits(
  existing: readonly EffectiveDated[],
  candidate: EffectiveDated,
): Result<void> {
  return validateNoOverlap([...existing, candidate]);
}

/**
 * Returns the closing patch for a period: the day before `nextEffectiveFrom`.
 *
 * Apply this to the *old* row and nothing else. Closing a period never edits
 * the values it carried while it was in effect.
 */
export function closePeriodBefore(nextEffectiveFrom: Date): { effectiveTo: Date } {
  const day = toCalendarDay(nextEffectiveFrom);
  return { effectiveTo: new Date(day.getTime() - 86_400_000) };
}

/**
 * Builds the `findAsOf(subjectId, date)` helper a module exposes over its own
 * effective-dated table.
 *
 * Modules supply only a loader; resolution semantics stay here so every module
 * resolves history the same way.
 *
 * ```ts
 * const findAssignmentAsOf = createFindAsOf(
 *   (affiliationId: string) => assignmentRepository.listFor(affiliationId),
 * );
 * ```
 */
export function createFindAsOf<TId, TRow extends EffectiveDated>(
  load: (subjectId: TId) => Promise<readonly TRow[]>,
): (subjectId: TId, date?: Date) => Promise<Result<TRow>> {
  return async (subjectId, date = new Date()) => {
    const resolved = resolveAsOf(await load(subjectId), date);
    if (resolved === null) {
      return err(
        ERROR_CODES.NO_EFFECTIVE_RECORD,
        `No record is in effect for this subject on ${toCalendarDay(date).toISOString().slice(0, 10)}.`,
      );
    }
    return ok(resolved);
  };
}
