import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PAGE_SIZE,
  ERROR_CODES,
  MAX_PAGE_SIZE,
  err,
  isErr,
  isOk,
  ok,
  paginated,
  unwrap,
} from '@/lib/result';

describe('Result', () => {
  it('discriminates on ok', () => {
    const success = ok({ id: 'p-1' });
    const failure = err(ERROR_CODES.NOT_FOUND, 'No such person.');

    expect(isOk(success)).toBe(true);
    expect(isErr(failure)).toBe(true);
    if (success.ok) expect(success.data.id).toBe('p-1');
    if (!failure.ok) expect(failure.error.code).toBe('NOT_FOUND');
  });

  it('omits details entirely when none are given, rather than returning undefined', () => {
    const failure = err(ERROR_CODES.PERMISSION_DENIED, 'Not permitted.');
    if (!failure.ok) expect('details' in failure.error).toBe(false);
  });

  it('carries the policy clause on a rule violation so a rejection is traceable', () => {
    const failure = err(ERROR_CODES.RULE_VIOLATION, 'Casual leave cannot exceed three consecutive days.', [
      { message: 'days beyond the third are recorded as loss of pay', clause: 'Policy 3.4 / ASM-08' },
    ]);
    if (!failure.ok) expect(failure.error.details?.[0]?.clause).toBe('Policy 3.4 / ASM-08');
  });

  it('unwrap throws with the code and message on failure', () => {
    expect(() => unwrap(err(ERROR_CODES.NOT_FOUND, 'No such person.'))).toThrow('NOT_FOUND: No such person.');
  });

  it('unwrap returns the value on success', () => {
    expect(unwrap(ok(42))).toBe(42);
  });
});

describe('pagination', () => {
  it('defaults to 25 and caps at 200 (CLAUDE.md §5)', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(25);
    expect(MAX_PAGE_SIZE).toBe(200);
  });

  it('wraps a list with its meta', () => {
    const page = paginated([{ id: 'a' }], { page: 1, pageSize: 25, total: 1 });
    expect(page.data).toHaveLength(1);
    expect(page.meta.total).toBe(1);
  });
});
