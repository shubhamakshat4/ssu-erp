/**
 * How an approval queue reads. Pure, and deliberately free of module imports.
 *
 * The resolution of *what* a request is about needs business/leave and lands in
 * `approval-subjects.ts`. The wording of it needs nothing at all, and keeping
 * the two apart is what lets the wording be tested without a database — the
 * same split the modules themselves make between `domain/` and `application/`.
 */

export interface SubjectFact {
  readonly label: string;
  readonly value: string;
}

export interface ApprovalSubject {
  readonly entityType: string;
  readonly entityId: string;
  /** "Leave application" — what kind of thing is being decided. */
  readonly kind: string;
  /** "Casual Leave — 12 to 14 Aug 2026". */
  readonly title: string;
  /** The handful of things worth seeing without opening the request. */
  readonly facts: readonly SubjectFact[];
  /** Deep link into the owning module's own screen, where one exists. */
  readonly href: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A calendar day, read in UTC.
 *
 * Date-only values are stored as UTC midnight (CLAUDE.md §4). Formatting one
 * through the server's local zone renders 1 August as 31 July everywhere west
 * of Greenwich, which on a leave application is not a cosmetic error.
 */
export function formatDay(value: Date): string {
  return `${String(value.getUTCDate())} ${MONTHS[value.getUTCMonth()] ?? '?'} ${String(value.getUTCFullYear())}`;
}

/** "12 Aug 2026" for one day, "12 to 14 Aug 2026" for a range. */
export function formatDayRange(from: Date, to: Date): string {
  if (from.getTime() === to.getTime()) return formatDay(from);
  if (from.getUTCFullYear() === to.getUTCFullYear() && from.getUTCMonth() === to.getUTCMonth()) {
    return `${String(from.getUTCDate())} to ${formatDay(to)}`;
  }
  return `${formatDay(from)} to ${formatDay(to)}`;
}

/**
 * How long something has been waiting, for the ageing column.
 *
 * Deliberately coarse. An approver deciding what to pick up does not need
 * "2 days, 4 hours and 11 minutes"; they need to see what has sat longest.
 */
export function describeAgeing(waitingSince: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - waitingSince.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} ${hours === 1 ? 'hour' : 'hours'}`;

  const days = Math.floor(hours / 24);
  return `${String(days)} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * What a request looks like when its module cannot describe it.
 *
 * Reached when a later release submits an entity type this has not been taught,
 * or when the approver may act on a request but not read the thing itself.
 * Either way the request stays actionable: an approver who cannot see the
 * subject is better served by a row that says so than by one that quietly
 * disappears from their queue.
 */
export function unknownSubject(entityType: string, entityId: string): ApprovalSubject {
  return {
    entityType,
    entityId,
    kind: entityType.replace(/_/g, ' ').replace(/^./, (character) => character.toUpperCase()),
    title: 'Details are not visible to you',
    facts: [{ label: 'Reference', value: entityId.slice(0, 8) }],
    href: null,
  };
}

/**
 * How far a committee has got, in words.
 *
 * `votesStillNeeded` in the approval domain answers the arithmetic; this says
 * it out loud on the screen, because "2 of 5 decided, 1 more needed" is what
 * tells a member whether their vote is the one that settles it.
 */
export function describeQuorumProgress(
  quorumType: string,
  decided: number,
  members: number,
  stillNeeded: number,
): string {
  const cast = `${String(decided)} of ${String(members)} ${members === 1 ? 'member has' : 'members have'} decided`;
  if (stillNeeded <= 0) return `${cast} — the quorum is met.`;

  const rule =
    quorumType === 'ALL'
      ? 'every member must decide'
      : quorumType === 'MAJORITY'
        ? 'a majority is required'
        : quorumType === 'CHAIR_ONLY'
          ? 'only the chair’s decision counts'
          : 'any one member may settle it';

  return `${cast}; ${String(stillNeeded)} more ${stillNeeded === 1 ? 'is' : 'are'} needed — ${rule}.`;
}
