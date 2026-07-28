/**
 * Deterministic randomness for the demo data.
 *
 * A demo that changes between the rehearsal and the performance is a liability
 * (demo data spec §8), so nothing here uses `Math.random`. One fixed seed gives
 * the same 180 people, the same joining dates and the same eighteen months of
 * leave on every run — which also means a bug found while rehearsing is still
 * there to fix, rather than having reshuffled itself away.
 *
 * mulberry32: small, fast, and good enough for names and dates. It is not a
 * cryptographic generator and nothing here wants one.
 */
export interface Random {
  /** A float in [0, 1). */
  next(): number;
  /** An integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  /** One element, uniformly. */
  pick<T>(items: readonly T[]): T;
  /** `weight` in [0, 1] — the chance of true. */
  chance(weight: number): boolean;
  /** A new array, shuffled. The input is untouched. */
  shuffle<T>(items: readonly T[]): T[];
  /** `count` distinct elements, or all of them if there are fewer. */
  sample<T>(items: readonly T[], count: number): T[];
}

export function createRandom(seed: number): Random {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));

  const pick = <T>(items: readonly T[]): T => {
    const chosen = items[int(0, items.length - 1)];
    if (chosen === undefined) throw new Error('Cannot pick from an empty list.');
    return chosen;
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swap = int(0, index);
      const held = copy[index] as T;
      copy[index] = copy[swap] as T;
      copy[swap] = held;
    }
    return copy;
  };

  return {
    next,
    int,
    pick,
    chance: (weight) => next() < weight,
    shuffle,
    sample: (items, count) => shuffle(items).slice(0, Math.min(count, items.length)),
  };
}

/** The seed every demo run starts from. Changing it changes every demo name. */
export const DEMO_SEED = 20260728;

// ---------------------------------------------------------------------------
// Dates
//
// Everything is relative to the run date (spec §8), so "expiring in six days"
// is still true whenever the seeder is run — a hardcoded date is a scenario
// that silently stops demonstrating anything.
// ---------------------------------------------------------------------------

/** A date-only value at UTC midnight, as every date column stores it. */
export const calendarDay = (value: Date): Date =>
  new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));

export const addDays = (from: Date, days: number): Date =>
  calendarDay(new Date(from.getTime() + days * 86_400_000));

/**
 * Adds months, clamping to the end of the target month.
 *
 * `Date.UTC(2026, 13, 30)` overflows to 2 March rather than failing, so a naive
 * version turns "joined three months ago on the 30th" into a date in a month
 * nobody intended — and the ASM-18 scenarios turn on whether somebody joined on
 * the 15th or the 16th. Clamping keeps the day within the month asked for.
 */
export const addMonths = (from: Date, months: number): Date => {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth() + months;
  const lastDayOfTarget = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(from.getUTCDate(), lastDayOfTarget)));
};

export const addYears = (from: Date, years: number): Date => addMonths(from, years * 12);

export const iso = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * Runs `task` over `items`, at most `limit` at a time.
 *
 * Seeding through the service layer means one round trip per query against a
 * database that is not on this machine, and latency — not work — is what makes
 * it slow. Six at a time roughly halves the wall clock; much beyond that and
 * the numbering scheme's row lock serialises everything anyway.
 */
/**
 * Retries a service call that failed for a reason that is not its fault.
 *
 * Seeding is hundreds of transactions against a database on the other side of
 * the internet, on a free tier that occasionally answers "Response from the
 * Engine was empty" — a dropped connection, not a rejected write. Without this
 * one unlucky round trip in four hundred ends the whole seed, which is a
 * miserable way to lose ten minutes.
 *
 * Deliberately narrow: it retries thrown infrastructure errors. A service that
 * *returns* an error has made a decision, and repeating the question would not
 * change the answer.
 */
export async function withRetry<T>(task: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function inBatches<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        results[index] = await task(items[index] as T, index);
      }
    }),
  );

  return results;
}
