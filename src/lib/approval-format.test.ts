import { describe, expect, it } from 'vitest';

import {
  describeAgeing,
  describeQuorumProgress,
  formatDay,
  formatDayRange,
  unknownSubject,
} from '@/lib/approval-format';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('formatDay', () => {
  it('reads a calendar day in utc, not the server’s zone', () => {
    // Stored as UTC midnight (CLAUDE.md §4). Formatted locally on a machine
    // west of Greenwich this renders as the day before, which on a leave
    // application is a wrong answer rather than an untidy one.
    expect(formatDay(day('2026-08-01'))).toBe('1 Aug 2026');
    expect(formatDay(new Date('2026-08-01T00:00:00.000Z'))).toBe('1 Aug 2026');
  });
});

describe('formatDayRange', () => {
  it('says one date when the leave is one day', () => {
    expect(formatDayRange(day('2026-08-12'), day('2026-08-12'))).toBe('12 Aug 2026');
  });

  it('does not repeat the month within one month', () => {
    expect(formatDayRange(day('2026-08-12'), day('2026-08-14'))).toBe('12 to 14 Aug 2026');
  });

  it('spells both ends across a month boundary', () => {
    expect(formatDayRange(day('2026-08-30'), day('2026-09-02'))).toBe('30 Aug 2026 to 2 Sep 2026');
  });

  it('and across a year boundary', () => {
    expect(formatDayRange(day('2026-12-30'), day('2027-01-02'))).toBe('30 Dec 2026 to 2 Jan 2027');
  });
});

describe('describeAgeing', () => {
  const now = new Date('2026-08-14T12:00:00.000Z');

  it('rounds down to whole units, coarsening as it ages', () => {
    expect(describeAgeing(new Date('2026-08-14T11:59:30.000Z'), now)).toBe('just now');
    expect(describeAgeing(new Date('2026-08-14T11:40:00.000Z'), now)).toBe('20 minutes');
    expect(describeAgeing(new Date('2026-08-14T09:00:00.000Z'), now)).toBe('3 hours');
    expect(describeAgeing(new Date('2026-08-11T09:00:00.000Z'), now)).toBe('3 days');
  });

  it('does not say “1 days”', () => {
    expect(describeAgeing(new Date('2026-08-14T11:59:00.000Z'), now)).toBe('1 minute');
    expect(describeAgeing(new Date('2026-08-14T11:00:00.000Z'), now)).toBe('1 hour');
    expect(describeAgeing(new Date('2026-08-13T11:00:00.000Z'), now)).toBe('1 day');
  });
});

describe('describeQuorumProgress', () => {
  it('tells a member whether their vote is the one that settles it', () => {
    expect(describeQuorumProgress('MAJORITY', 2, 5, 1)).toBe(
      '2 of 5 members have decided; 1 more is needed — a majority is required.',
    );
  });

  it('says so plainly once the quorum is met', () => {
    expect(describeQuorumProgress('MAJORITY', 3, 5, 0)).toBe('3 of 5 members have decided — the quorum is met.');
  });

  it('names the rule in force, because the rules differ per committee', () => {
    expect(describeQuorumProgress('ALL', 1, 3, 2)).toContain('every member must decide');
    expect(describeQuorumProgress('CHAIR_ONLY', 0, 4, 1)).toContain('only the chair’s decision counts');
    expect(describeQuorumProgress('ANY', 0, 4, 1)).toContain('any one member may settle it');
  });
});

describe('unknownSubject', () => {
  it('keeps a request actionable when its subject cannot be read', () => {
    // A later release will submit entity types this file has not been taught,
    // and an approver may hold approval.request.act without holding read access
    // to the thing itself. Dropping the row would hide work from them.
    const subject = unknownSubject('sabbatical_bond', '0f7c1a52-9d3e-4c1b-9f2a-6b5d4e3c2a10');

    expect(subject.kind).toBe('Sabbatical bond');
    expect(subject.title).toBe('Details are not visible to you');
    expect(subject.href).toBeNull();
    expect(subject.facts[0]?.value).toBe('0f7c1a52');
  });
});
