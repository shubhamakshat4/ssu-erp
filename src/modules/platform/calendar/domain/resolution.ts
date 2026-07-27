/**
 * Calendar resolution. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * Resolution order, per the PRD: org unit calendar → location calendar →
 * entity default. Extended in one respect, deliberately: an org unit with no
 * calendar of its own inherits its *nearest ancestor's*. Without that, a
 * university would need a calendar row per department, and the acceptance
 * criterion — "a department-level override resolves ahead of the campus
 * calendar" — implies inheritance is the normal case and the override is the
 * exception.
 */

export interface CalendarCandidate {
  readonly id: string;
  readonly name: string;
  readonly year: number;
  readonly orgUnitId: string | null;
  readonly locationId: string | null;
  readonly legalEntityId: string | null;
  readonly isDefault: boolean;
}

export type CalendarSource = 'ORG_UNIT' | 'ANCESTOR_ORG_UNIT' | 'LOCATION' | 'ENTITY_DEFAULT' | 'GLOBAL_DEFAULT';

export interface ResolvedCalendar {
  readonly calendar: CalendarCandidate;
  /** Why this one won. Shown on screen so a surprising answer can be explained. */
  readonly source: CalendarSource;
}

/**
 * Picks the calendar that governs an affiliation.
 *
 * `orgUnitChain` is the unit itself followed by its ancestors, nearest first,
 * which is exactly what `getAncestorUnitIds` returns with the unit prepended.
 */
export function resolveCalendarFrom(
  candidates: readonly CalendarCandidate[],
  context: {
    readonly orgUnitChain: readonly string[];
    readonly locationId: string | null;
    readonly legalEntityId: string | null;
  },
): ResolvedCalendar | null {
  // 1. The unit's own calendar, then its ancestors' — nearest wins.
  for (const [index, unitId] of context.orgUnitChain.entries()) {
    const match = candidates.find((candidate) => candidate.orgUnitId === unitId);
    if (match !== undefined) {
      return { calendar: match, source: index === 0 ? 'ORG_UNIT' : 'ANCESTOR_ORG_UNIT' };
    }
  }

  // 2. The location's calendar.
  if (context.locationId !== null) {
    const match = candidates.find(
      (candidate) => candidate.orgUnitId === null && candidate.locationId === context.locationId,
    );
    if (match !== undefined) return { calendar: match, source: 'LOCATION' };
  }

  // 3. The legal entity's default.
  if (context.legalEntityId !== null) {
    const match = candidates.find(
      (candidate) => candidate.isDefault && candidate.legalEntityId === context.legalEntityId,
    );
    if (match !== undefined) return { calendar: match, source: 'ENTITY_DEFAULT' };
  }

  // 4. Any default for the year. A single-entity university usually has exactly
  //    one calendar, and refusing to resolve it because nobody set the entity id
  //    would fail every leave application for a configuration nicety.
  const fallback = candidates.find((candidate) => candidate.isDefault);
  return fallback === undefined ? null : { calendar: fallback, source: 'GLOBAL_DEFAULT' };
}

/** Human-readable explanation of why a calendar was chosen. */
export function describeSource(source: CalendarSource): string {
  switch (source) {
    case 'ORG_UNIT':
      return 'the unit’s own calendar';
    case 'ANCESTOR_ORG_UNIT':
      return 'inherited from a parent unit';
    case 'LOCATION':
      return 'the location’s calendar';
    case 'ENTITY_DEFAULT':
      return 'the legal entity’s default';
    case 'GLOBAL_DEFAULT':
      return 'the only default calendar for the year';
  }
}

/**
 * Every calendar that applies, most specific first.
 *
 * The *working pattern* comes from the winner alone — a pattern has to be one
 * coherent answer, and merging two would be meaningless. *Holidays* come from
 * the whole chain, and that difference matters: a department that overrides the
 * calendar to work a five-day week has not stopped observing Republic Day.
 *
 * Without this, creating a unit calendar to change Saturdays would silently
 * delete every national holiday for that unit, and nobody would find out until
 * somebody was marked absent on Independence Day.
 */
export function resolveCalendarChain(
  candidates: readonly CalendarCandidate[],
  context: {
    readonly orgUnitChain: readonly string[];
    readonly locationId: string | null;
    readonly legalEntityId: string | null;
  },
): readonly ResolvedCalendar[] {
  const chain: ResolvedCalendar[] = [];
  const seen = new Set<string>();

  const add = (calendar: CalendarCandidate | undefined, source: CalendarSource): void => {
    if (calendar === undefined || seen.has(calendar.id)) return;
    seen.add(calendar.id);
    chain.push({ calendar, source });
  };

  for (const [index, unitId] of context.orgUnitChain.entries()) {
    add(
      candidates.find((candidate) => candidate.orgUnitId === unitId),
      index === 0 ? 'ORG_UNIT' : 'ANCESTOR_ORG_UNIT',
    );
  }

  if (context.locationId !== null) {
    add(
      candidates.find(
        (candidate) => candidate.orgUnitId === null && candidate.locationId === context.locationId,
      ),
      'LOCATION',
    );
  }

  if (context.legalEntityId !== null) {
    add(
      candidates.find((candidate) => candidate.isDefault && candidate.legalEntityId === context.legalEntityId),
      'ENTITY_DEFAULT',
    );
  }

  add(
    candidates.find((candidate) => candidate.isDefault),
    'GLOBAL_DEFAULT',
  );

  return chain;
}
