import { describe, expect, it } from 'vitest';

import { hashPassword, verifyPassword } from '@/lib/password';

describe('hashPassword / verifyPassword', () => {
  it('accepts the correct password', async () => {
    const stored = await hashPassword('ssu-demo-2026');
    expect(await verifyPassword('ssu-demo-2026', stored)).toBe(true);
  });

  it('rejects the wrong password', async () => {
    const stored = await hashPassword('ssu-demo-2026');
    expect(await verifyPassword('ssu-demo-2025', stored)).toBe(false);
  });

  it('never stores the password itself', async () => {
    expect(await hashPassword('ssu-demo-2026')).not.toContain('ssu-demo-2026');
  });

  it('salts, so two people with the same password have different hashes', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('carries its parameters, so they can be raised later without invalidating old hashes', async () => {
    expect((await hashPassword('x')).split('$').slice(0, 4)).toEqual(['scrypt', '16384', '8', '1']);
  });

  it('returns false rather than throwing for an account with no password', async () => {
    expect(await verifyPassword('anything', null)).toBe(false);
  });

  it('returns false for a malformed stored value rather than crashing the login route', async () => {
    for (const bad of ['', 'garbage', 'scrypt$1$2$3', 'bcrypt$16384$8$1$aa$bb']) {
      expect(await verifyPassword('x', bad)).toBe(false);
    }
  });

  it('handles unicode passwords', async () => {
    const stored = await hashPassword('ଓଡ଼ିଶା-2026');
    expect(await verifyPassword('ଓଡ଼ିଶା-2026', stored)).toBe(true);
  });
}, 30_000);
