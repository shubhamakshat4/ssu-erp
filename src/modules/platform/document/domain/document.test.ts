import { describe, expect, it } from 'vitest';

import {
  MAX_FILE_BYTES,
  canViewDocument,
  daysUntilExpiry,
  expiryState,
  validateUpload,
} from '@/modules/platform/document/domain/document';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day('2026-07-27');

describe('validateUpload', () => {
  const valid = { fileName: 'certificate.pdf', mimeType: 'application/pdf', sizeBytes: 1024 };

  it('accepts a small PDF', () => {
    expect(validateUpload(valid).ok).toBe(true);
  });

  it('rejects an empty file', () => {
    expect(validateUpload({ ...valid, sizeBytes: 0 }).ok).toBe(false);
  });

  it('rejects a file over the limit and says how big it was', () => {
    const result = validateUpload({ ...valid, sizeBytes: MAX_FILE_BYTES + 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.details?.[0]?.message).toMatch(/the limit is 5 MB/);
  });

  it('rejects an unaccepted type and names the accepted ones', () => {
    const result = validateUpload({ ...valid, mimeType: 'application/zip' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.details?.[0]?.message).toMatch(/PDF, JPEG, PNG/);
  });

  it('rejects an expiry before the valid-from date', () => {
    const result = validateUpload({
      ...valid,
      validFrom: day('2026-06-01'),
      expiresOn: day('2026-01-01'),
    });
    expect(result.ok).toBe(false);
  });

  it('accepts a document that never expires', () => {
    expect(validateUpload({ ...valid, validFrom: day('2026-01-01'), expiresOn: null }).ok).toBe(true);
  });
});

describe('canViewDocument', () => {
  const nonConfidential = {
    isConfidential: false,
    restrictedToRoleIds: [],
    ownerType: 'person',
    ownerId: 'person-1',
  };

  const confidential = {
    isConfidential: true,
    restrictedToRoleIds: ['role-hr-manager'],
    ownerType: 'person',
    ownerId: 'person-1',
  };

  it('lets a general reader see a non-confidential document', () => {
    expect(canViewDocument(nonConfidential, { roleIds: [], personId: null, canReadAll: true })).toBe(true);
  });

  it('refuses someone with no document read permission', () => {
    expect(canViewDocument(nonConfidential, { roleIds: [], personId: null, canReadAll: false })).toBe(false);
  });

  it('hides a confidential document from a role not listed', () => {
    expect(
      canViewDocument(confidential, { roleIds: ['role-hr-executive'], personId: null, canReadAll: true }),
    ).toBe(false);
  });

  it('shows a confidential document to a role that is listed', () => {
    expect(
      canViewDocument(confidential, { roleIds: ['role-hr-manager'], personId: null, canReadAll: false }),
    ).toBe(true);
  });

  it('always shows a person their own document, confidential or not', () => {
    expect(canViewDocument(confidential, { roleIds: [], personId: 'person-1', canReadAll: false })).toBe(true);
  });

  it('treats a confidential document with no roles listed as visible to nobody else', () => {
    // An empty list means "no role has been granted this". Reading it as "every
    // role" would invert the flag in exactly the case where someone forgot.
    const orphaned = { ...confidential, restrictedToRoleIds: [] };
    expect(canViewDocument(orphaned, { roleIds: ['role-hr-manager'], personId: null, canReadAll: true })).toBe(
      false,
    );
  });

  it('does not treat a same-id document of another owner type as the viewer’s own', () => {
    const leaveDocument = { ...nonConfidential, ownerType: 'leave_application' };
    expect(canViewDocument(leaveDocument, { roleIds: [], personId: 'person-1', canReadAll: false })).toBe(false);
  });
});

describe('daysUntilExpiry', () => {
  it('counts forward to the expiry date', () => {
    expect(daysUntilExpiry(day('2026-08-06'), TODAY)).toBe(10);
  });

  it('is zero on the day itself', () => {
    expect(daysUntilExpiry(TODAY, TODAY)).toBe(0);
  });

  it('is negative once expired', () => {
    expect(daysUntilExpiry(day('2026-07-20'), TODAY)).toBe(-7);
  });

  it('is null for a document that never expires', () => {
    expect(daysUntilExpiry(null, TODAY)).toBeNull();
  });
});

describe('expiryState', () => {
  it('flags a document expiring inside the warning window', () => {
    expect(expiryState(day('2026-08-06'), 30, TODAY)).toBe('EXPIRING_SOON');
  });

  it('leaves one well in the future alone', () => {
    expect(expiryState(day('2027-01-01'), 30, TODAY)).toBe('VALID');
  });

  it('reports an expired document as expired, not as expiring', () => {
    expect(expiryState(day('2026-07-01'), 30, TODAY)).toBe('EXPIRED');
  });

  it('includes the boundary day in the warning window', () => {
    expect(expiryState(day('2026-08-26'), 30, TODAY)).toBe('EXPIRING_SOON');
    expect(expiryState(day('2026-08-27'), 30, TODAY)).toBe('VALID');
  });

  it('reports a document with no expiry as never expiring', () => {
    expect(expiryState(null, 30, TODAY)).toBe('NEVER_EXPIRES');
  });
});
