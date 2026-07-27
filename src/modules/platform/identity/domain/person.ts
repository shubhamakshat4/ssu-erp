/**
 * Person rules. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * A Person is a human being: one row, forever. Nothing in this file may depend
 * on employment, because a person outlives every affiliation they hold.
 */
import type { SensitivitySpec } from '@/lib/masking';
import { ERROR_CODES, err, ok, type AppErrorDetail, type Result } from '@/lib/result';

export const PERSON_STATUSES = ['ACTIVE', 'INACTIVE', 'DECEASED'] as const;
export type PersonStatus = (typeof PERSON_STATUSES)[number];

export const GENDERS = ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'] as const;
export type Gender = (typeof GENDERS)[number];

export const BLOOD_GROUPS = [
  'A_POSITIVE',
  'A_NEGATIVE',
  'B_POSITIVE',
  'B_NEGATIVE',
  'AB_POSITIVE',
  'AB_NEGATIVE',
  'O_POSITIVE',
  'O_NEGATIVE',
] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const IDENTIFIER_TYPES = ['AADHAAR', 'PAN', 'PASSPORT', 'PF', 'ESI', 'UAN'] as const;
export type IdentifierType = (typeof IDENTIFIER_TYPES)[number];

export const ADDRESS_TYPES = ['PERMANENT', 'CURRENT'] as const;
export type AddressType = (typeof ADDRESS_TYPES)[number];

/**
 * Which fields are sensitive, and which permission reveals them.
 *
 * One spec, used by every read path. Adding a sensitive column here masks it
 * everywhere at once; masking it at a call site masks it in exactly one place
 * and leaves the rest to be found by an auditor.
 */
export const PERSON_SENSITIVITY: SensitivitySpec<Record<string, unknown>> = {
  dateOfBirth: { kind: 'DATE_OF_BIRTH', unmaskPermission: 'identity.person.unmask' },
};

export const IDENTIFIER_SENSITIVITY: Record<IdentifierType, { kind: 'AADHAAR' | 'PAN' | 'PASSPORT' | 'PF_UAN' }> = {
  AADHAAR: { kind: 'AADHAAR' },
  PAN: { kind: 'PAN' },
  PASSPORT: { kind: 'PASSPORT' },
  PF: { kind: 'PF_UAN' },
  ESI: { kind: 'PF_UAN' },
  UAN: { kind: 'PF_UAN' },
};

export const IDENTIFIER_UNMASK_PERMISSION = 'identity.identifier.unmask';

/** Display name, honouring a preferred name where one is recorded. */
export function displayNameOf(person: {
  title?: string | null;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  preferredName?: string | null;
}): string {
  const given = person.preferredName?.trim() || person.firstName;
  return [person.title, given, person.middleName, person.lastName]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ');
}

/** Full legal name, ignoring any preferred name. For documents and letters. */
export function legalNameOf(person: {
  firstName: string;
  middleName?: string | null;
  lastName: string;
}): string {
  return [person.firstName, person.middleName, person.lastName]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ');
}

// ---------------------------------------------------------------------------
// Identifier formats
// ---------------------------------------------------------------------------

const AADHAAR_PATTERN = /^\d{12}$/;
const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;
const PASSPORT_PATTERN = /^[A-Z][0-9]{7}$/;
const UAN_PATTERN = /^\d{12}$/;

export function normaliseIdentifier(type: IdentifierType, value: string): string {
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  return type === 'PAN' || type === 'PASSPORT' ? compact : compact;
}

/**
 * Validates an identifier's format.
 *
 * Format only — this cannot tell whether a number is genuine, and it does not
 * pretend to. Verification is a separate, recorded act (`is_verified`).
 */
export function validateIdentifier(type: IdentifierType, rawValue: string): Result<string> {
  const value = normaliseIdentifier(type, rawValue);

  if (value.length === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'An identifier value is required.', [
      { field: 'value', message: 'must not be blank' },
    ]);
  }

  const reject = (message: string): Result<string> =>
    err(ERROR_CODES.VALIDATION_FAILED, `That does not look like a valid ${type.toLowerCase()}.`, [
      { field: 'value', message },
    ]);

  switch (type) {
    case 'AADHAAR':
      return AADHAAR_PATTERN.test(value) ? ok(value) : reject('Aadhaar is twelve digits');
    case 'PAN':
      return PAN_PATTERN.test(value) ? ok(value) : reject('PAN is five letters, four digits, then a letter');
    case 'PASSPORT':
      return PASSPORT_PATTERN.test(value) ? ok(value) : reject('passport is a letter followed by seven digits');
    case 'UAN':
      return UAN_PATTERN.test(value) ? ok(value) : reject('UAN is twelve digits');
    case 'PF':
    case 'ESI':
      // Formats vary by establishment and are not worth guessing at (guardrail 15).
      return value.length <= 32 ? ok(value) : reject('must be 32 characters or fewer');
  }
}

/** The trailing characters kept in clear, so a masked value is still recognisable. */
export function hintFor(type: IdentifierType, normalisedValue: string): string {
  const visible = type === 'PASSPORT' ? 3 : 4;
  return normalisedValue.slice(-visible);
}

// ---------------------------------------------------------------------------
// Person validation
// ---------------------------------------------------------------------------

export interface PersonInput {
  readonly firstName: string;
  readonly lastName: string;
  readonly dateOfBirth?: Date | null;
  readonly personalEmail?: string | null;
  readonly status?: PersonStatus;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The upper bound on a plausible working age. Anything older is a data-entry error. */
const MAX_AGE_YEARS = 100;
const MIN_AGE_YEARS = 14;

export function validatePerson(input: PersonInput, today: Date = new Date()): Result<void> {
  const details: AppErrorDetail[] = [];

  if (input.firstName.trim().length === 0) {
    details.push({ field: 'firstName', message: 'is required' });
  }
  if (input.lastName.trim().length === 0) {
    details.push({ field: 'lastName', message: 'is required' });
  }
  if (input.personalEmail != null && input.personalEmail.length > 0 && !EMAIL_PATTERN.test(input.personalEmail)) {
    details.push({ field: 'personalEmail', message: 'is not a valid email address' });
  }

  if (input.dateOfBirth != null) {
    const age = yearsBetween(input.dateOfBirth, today);
    if (input.dateOfBirth.getTime() > today.getTime()) {
      details.push({ field: 'dateOfBirth', message: 'cannot be in the future' });
    } else if (age > MAX_AGE_YEARS) {
      details.push({ field: 'dateOfBirth', message: `implies an age over ${MAX_AGE_YEARS}` });
    } else if (age < MIN_AGE_YEARS) {
      details.push({ field: 'dateOfBirth', message: `implies an age under ${MIN_AGE_YEARS}` });
    }
  }

  if (details.length > 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'Some details need correcting.', details);
  }
  return ok(undefined);
}

export function yearsBetween(from: Date, to: Date): number {
  let years = to.getUTCFullYear() - from.getUTCFullYear();
  const monthDelta = to.getUTCMonth() - from.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && to.getUTCDate() < from.getUTCDate())) {
    years -= 1;
  }
  return years;
}
