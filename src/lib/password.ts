/**
 * Password hashing for the proof-of-concept credentials provider.
 *
 * scrypt from `node:crypto` rather than bcrypt or argon2: no native dependency
 * to build on three developer machines and a Netlify runtime, and it is a
 * memory-hard KDF, which is the property that matters. Real deployments
 * authenticate against the university's identity provider and never reach here.
 *
 * Stored as `scrypt$N$r$p$salt$hash`, all base64url. The parameters travel with
 * the hash so they can be raised later without invalidating existing passwords.
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

const PARAMS = { N: 16_384, r: 8, p: 1 };
const KEY_BYTES = 32;
const SALT_BYTES = 16;
// scrypt's default maxmem (32 MB) is below what N=16384, r=8 needs.
const MAX_MEM = 64 * 1024 * 1024;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, KEY_BYTES, { ...PARAMS, maxmem: MAX_MEM });
  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

/**
 * Verifies a password against a stored hash.
 *
 * Returns false rather than throwing on a malformed hash: a corrupt row must
 * deny access, not crash the login route in a way that distinguishes it from a
 * wrong password.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (stored === null) return false;

  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, n, r, p, saltPart, hashPart] = parts as [string, string, string, string, string, string];

  try {
    const expected = Buffer.from(hashPart, 'base64url');
    const derived = await scrypt(password, Buffer.from(saltPart, 'base64url'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: MAX_MEM,
    });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
