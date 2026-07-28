import { describe, expect, it } from 'vitest';

import { emailLocalPart, generateName } from '../../prisma/seed/demo/names';
import { addDays, addMonths, calendarDay, createRandom, inBatches } from '../../prisma/seed/demo/random';

describe('createRandom', () => {
  it('gives the same sequence for the same seed', () => {
    // The whole point: a demo that changes between rehearsal and performance
    // cannot be rehearsed (demo data spec §8).
    const first = createRandom(20260728);
    const second = createRandom(20260728);
    const sequence = () => Array.from({ length: 20 }, () => first.next());
    const again = () => Array.from({ length: 20 }, () => second.next());
    expect(sequence()).toEqual(again());
  });

  it('and a different sequence for a different seed', () => {
    expect(createRandom(1).next()).not.toBe(createRandom(2).next());
  });

  it('keeps int within both bounds inclusively', () => {
    const random = createRandom(7);
    const drawn = Array.from({ length: 500 }, () => random.int(3, 5));
    expect(Math.min(...drawn)).toBe(3);
    expect(Math.max(...drawn)).toBe(5);
  });

  it('shuffles without losing or duplicating anything', () => {
    const random = createRandom(11);
    const source = Array.from({ length: 50 }, (_, index) => index);
    const shuffled = random.shuffle(source);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(source);
    expect(source[0]).toBe(0);
  });

  it('samples distinct elements', () => {
    const random = createRandom(13);
    const sample = random.sample(['a', 'b', 'c', 'd', 'e'], 3);
    expect(sample).toHaveLength(3);
    expect(new Set(sample).size).toBe(3);
  });
});

describe('dates', () => {
  it('reduces a timestamp to its calendar day at utc midnight', () => {
    expect(calendarDay(new Date('2026-07-28T18:45:00.000Z')).toISOString()).toBe('2026-07-28T00:00:00.000Z');
  });

  it('crosses month and year boundaries', () => {
    expect(addDays(new Date('2026-12-30T00:00:00.000Z'), 3).toISOString()).toBe('2027-01-02T00:00:00.000Z');
  });

  it('clamps to the end of a shorter month rather than overflowing past it', () => {
    // Date.UTC(2026, 13, 30) is 2 March, not 28 February. Left alone that turns
    // "joined three months ago" into a date in a month nobody chose, and the
    // ASM-18 scenarios turn on the 15th against the 16th.
    expect(addMonths(new Date('2026-11-30T00:00:00.000Z'), 3).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(addMonths(new Date('2026-01-31T00:00:00.000Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addMonths(new Date('2026-03-16T00:00:00.000Z'), -1).toISOString()).toBe('2026-02-16T00:00:00.000Z');
  });
});

describe('generateName', () => {
  it('never hands out the same name twice', () => {
    const random = createRandom(3);
    const used = new Set<string>();
    const names = Array.from({ length: 150 }, () =>
      generateName(random, random.next() < 0.5 ? 'MALE' : 'FEMALE', used),
    );
    const full = names.map((name) => `${name.firstName} ${name.lastName}`);
    expect(new Set(full).size).toBe(full.length);
  });

  it('draws given names from the pool matching the gender', () => {
    const random = createRandom(5);
    const used = new Set<string>();
    const women = Array.from({ length: 40 }, () => generateName(random, 'FEMALE', used));
    // Distinct pools, so no woman is called Ramesh — a detail an audience of
    // HR staff notices immediately.
    expect(women.every((name) => name.gender === 'FEMALE')).toBe(true);
    expect(women.some((name) => name.middleName !== null)).toBe(true);
  });
});

describe('emailLocalPart', () => {
  it('disambiguates rather than colliding', () => {
    const taken = new Set<string>();
    const name = { firstName: 'Subrat', middleName: null, lastName: 'Mohanty', gender: 'MALE' } as const;
    expect(emailLocalPart(name, taken)).toBe('subrat.mohanty');
    expect(emailLocalPart(name, taken)).toBe('subrat.mohanty2');
    expect(emailLocalPart(name, taken)).toBe('subrat.mohanty3');
  });
});

describe('inBatches', () => {
  it('keeps results in the order of the input, not of completion', async () => {
    const items = [40, 10, 30, 0, 20];
    const results = await inBatches(items, 3, async (item) => {
      await new Promise((resolve) => setTimeout(resolve, item / 10));
      return item;
    });
    expect(results).toEqual(items);
  });

  it('never runs more than the limit at once', async () => {
    let running = 0;
    let peak = 0;
    await inBatches(Array.from({ length: 20 }, (_, index) => index), 4, async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
    });
    expect(peak).toBeLessThanOrEqual(4);
  });
});
