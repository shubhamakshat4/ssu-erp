import { describe, expect, it } from 'vitest';

import { decrypt, encrypt, fingerprint, fingerprintsMatch } from '@/lib/crypto';

const AADHAAR = '234567890123';

describe('encrypt / decrypt', () => {
  it('round-trips a value', () => {
    const result = decrypt(encrypt(AADHAAR));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toBe(AADHAAR);
  });

  it('produces a different ciphertext each time, so the column does not leak duplicates', () => {
    expect(encrypt(AADHAAR)).not.toBe(encrypt(AADHAAR));
  });

  it('never contains the plaintext', () => {
    expect(encrypt(AADHAAR)).not.toContain(AADHAAR);
  });

  it('fails rather than returning plausible rubbish when the ciphertext is tampered with', () => {
    const stored = encrypt(AADHAAR);
    const parts = stored.split('.');
    const tampered = [parts[0], parts[1], parts[2], `${parts[3]}AA`].join('.');
    expect(decrypt(tampered).ok).toBe(false);
  });

  it('fails when the authentication tag is swapped', () => {
    const a = encrypt(AADHAAR).split('.');
    const b = encrypt('999999999999').split('.');
    expect(decrypt([a[0], a[1], b[2], a[3]].join('.')).ok).toBe(false);
  });

  it('rejects a value that is not in the stored format', () => {
    expect(decrypt('plain text').ok).toBe(false);
    expect(decrypt('v2.a.b.c').ok).toBe(false);
  });

  it('round-trips an empty string and unicode', () => {
    for (const value of ['', 'ଓଡ଼ିଶା', 'Ananya Mohapatra']) {
      const result = decrypt(encrypt(value));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data).toBe(value);
    }
  });
});

describe('fingerprint', () => {
  it('is deterministic, so a duplicate can be found without decrypting every row', () => {
    expect(fingerprint(AADHAAR)).toBe(fingerprint(AADHAAR));
  });

  it('ignores spacing and case, which vary by how the value was typed', () => {
    expect(fingerprint('2345 6789 0123')).toBe(fingerprint('234567890123'));
    expect(fingerprint('abcde1234f')).toBe(fingerprint('ABCDE1234F'));
  });

  it('differs for different values', () => {
    expect(fingerprint(AADHAAR)).not.toBe(fingerprint('999999999999'));
  });

  it('does not reveal the value', () => {
    expect(fingerprint(AADHAAR)).not.toContain(AADHAAR);
  });
});

describe('fingerprintsMatch', () => {
  it('matches equal fingerprints and rejects others', () => {
    expect(fingerprintsMatch(fingerprint(AADHAAR), fingerprint(AADHAAR))).toBe(true);
    expect(fingerprintsMatch(fingerprint(AADHAAR), fingerprint('999999999999'))).toBe(false);
  });

  it('returns false rather than throwing on a length mismatch', () => {
    expect(fingerprintsMatch(fingerprint(AADHAAR), 'AAAA')).toBe(false);
  });
});
