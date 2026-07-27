/**
 * Document rules. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { ERROR_CODES, err, ok, type AppErrorDetail, type Result } from '@/lib/result';

/** Conventional categories. Free-form in the column so a module can add its own. */
export const DOCUMENT_CATEGORIES = [
  'MEDICAL_CERTIFICATE',
  'FITNESS_CERTIFICATE',
  'BOND',
  'CONTRACT',
  'APPOINTMENT_LETTER',
  'DEGREE_CERTIFICATE',
  'EXPERIENCE_CERTIFICATE',
  'IDENTITY_PROOF',
  'PHOTOGRAPH',
  'OTHER',
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/** What the proof of concept accepts. Deliberately narrow. */
export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'text/plain',
] as const;

/** 5 MB. Bytes live in Postgres for the POC, so this is a real constraint. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface UploadCandidate {
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly validFrom?: Date | null;
  readonly expiresOn?: Date | null;
}

export function validateUpload(candidate: UploadCandidate): Result<void> {
  const details: AppErrorDetail[] = [];

  if (candidate.fileName.trim().length === 0) {
    details.push({ field: 'fileName', message: 'is required' });
  }
  if (candidate.sizeBytes <= 0) {
    details.push({ field: 'file', message: 'is empty' });
  }
  if (candidate.sizeBytes > MAX_FILE_BYTES) {
    details.push({
      field: 'file',
      message: `is ${(candidate.sizeBytes / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_FILE_BYTES / 1024 / 1024} MB`,
    });
  }
  if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(candidate.mimeType)) {
    details.push({
      field: 'file',
      message: `${candidate.mimeType} is not accepted — use PDF, JPEG, PNG or plain text`,
    });
  }
  if (
    candidate.validFrom != null &&
    candidate.expiresOn != null &&
    toCalendarDay(candidate.expiresOn).getTime() < toCalendarDay(candidate.validFrom).getTime()
  ) {
    details.push({ field: 'expiresOn', message: 'cannot be before the valid-from date' });
  }

  if (details.length > 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'That file cannot be accepted.', details);
  }
  return ok(undefined);
}

export interface DocumentAccessSubject {
  readonly isConfidential: boolean;
  readonly restrictedToRoleIds: readonly string[];
  /** Who the document is about, where that is a person. */
  readonly ownerType: string;
  readonly ownerId: string;
}

export interface DocumentViewer {
  readonly roleIds: readonly string[];
  readonly personId: string | null;
  /** Holds the blanket document read permission. */
  readonly canReadAll: boolean;
}

/**
 * Whether a viewer may see a document.
 *
 * A confidential document with an empty role list is visible to nobody but its
 * subject and a blanket reader. That is deliberate: an empty list means "no
 * role has been granted this", and reading it as "every role" would invert the
 * meaning of the flag in exactly the case where someone forgot to fill it in.
 */
export function canViewDocument(document: DocumentAccessSubject, viewer: DocumentViewer): boolean {
  // The subject of a document always sees their own.
  if (document.ownerType === 'person' && viewer.personId !== null && viewer.personId === document.ownerId) {
    return true;
  }

  if (!document.isConfidential) return viewer.canReadAll;

  return document.restrictedToRoleIds.some((roleId) => viewer.roleIds.includes(roleId));
}

/** Days until a document expires. Negative once it has. Null when it never does. */
export function daysUntilExpiry(expiresOn: Date | null, asOf: Date = new Date()): number | null {
  if (expiresOn === null) return null;
  const diff = toCalendarDay(expiresOn).getTime() - toCalendarDay(asOf).getTime();
  return Math.round(diff / 86_400_000);
}

export type ExpiryState = 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'NEVER_EXPIRES';

/** How a document's expiry reads on screen and to the expiry job. */
export function expiryState(expiresOn: Date | null, warnWithinDays = 30, asOf: Date = new Date()): ExpiryState {
  const days = daysUntilExpiry(expiresOn, asOf);
  if (days === null) return 'NEVER_EXPIRES';
  if (days < 0) return 'EXPIRED';
  return days <= warnWithinDays ? 'EXPIRING_SOON' : 'VALID';
}
