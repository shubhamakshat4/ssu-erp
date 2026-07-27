/**
 * Field-level encryption for identifiers the university is legally obliged to
 * protect: Aadhaar, PAN, passport, PF, ESI, UAN, and later bank details.
 *
 * AES-256-GCM. Authenticated, so a tampered ciphertext fails to decrypt rather
 * than returning plausible rubbish. A fresh random IV per value, so encrypting
 * the same Aadhaar twice does not produce the same ciphertext — otherwise the
 * column leaks which employees share an identifier.
 *
 * The stored format is `v1.<iv>.<authTag>.<ciphertext>`, all base64url. The
 * version prefix is there so a key rotation or algorithm change can decrypt old
 * rows while writing new ones.
 *
 * This is not a substitute for a KMS. For production the key should come from
 * one; `ENCRYPTION_KEY` is a configuration value precisely so that swapping the
 * source is a config change.
 */
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

import { getConfig } from '@/lib/config';
import { ERROR_CODES, err, ok, type Result } from '@/lib/result';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const VERSION = 'v1';

function key(): Buffer {
  const raw = Buffer.from(getConfig().ENCRYPTION_KEY, 'base64');
  if (raw.length !== 32) {
    throw new Error('ENCRYPTION_KEY must decode to exactly 32 bytes (base64 of 256 bits).');
  }
  return raw;
}

/** Encrypts a value for storage. Returns the opaque string to persist. */
export function encrypt(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [VERSION, iv.toString('base64url'), authTag.toString('base64url'), ciphertext.toString('base64url')].join(
    '.',
  );
}

/**
 * Decrypts a stored value.
 *
 * Returns a Result rather than throwing: a row that fails to decrypt means a
 * key mismatch or tampering, and the caller needs to surface that as an error
 * the user can act on, not a stack trace.
 */
export function decrypt(stored: string): Result<string> {
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    return err(ERROR_CODES.INTERNAL_ERROR, 'Stored value is not in a recognised encrypted format.');
  }

  const [, ivPart, tagPart, cipherPart] = parts as [string, string, string, string];

  try {
    const authTag = Buffer.from(tagPart, 'base64url');
    if (authTag.length !== AUTH_TAG_BYTES) {
      return err(ERROR_CODES.INTERNAL_ERROR, 'Stored value has a malformed authentication tag.');
    }

    const decipher = createDecipheriv(ALGORITHM, key(), Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(cipherPart, 'base64url')),
      decipher.final(),
    ]);
    return ok(plaintext.toString('utf8'));
  } catch {
    // Deliberately opaque. Distinguishing "wrong key" from "tampered" tells an
    // attacker which one they achieved.
    return err(ERROR_CODES.INTERNAL_ERROR, 'Stored value could not be decrypted.');
  }
}

/**
 * A deterministic, non-reversible fingerprint of a value.
 *
 * Encryption is randomised, so it cannot answer "does this Aadhaar already
 * exist?". This can, without storing anything that reveals the number.
 */
export function fingerprint(value: string): string {
  const normalised = value.replace(/\s+/g, '').toUpperCase();
  const cipher = createCipheriv(ALGORITHM, key(), Buffer.alloc(IV_BYTES));
  cipher.update(normalised, 'utf8');
  cipher.final();
  return cipher.getAuthTag().toString('base64url');
}

/** Constant-time comparison of two fingerprints. */
export function fingerprintsMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, 'base64url');
  const right = Buffer.from(b, 'base64url');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
