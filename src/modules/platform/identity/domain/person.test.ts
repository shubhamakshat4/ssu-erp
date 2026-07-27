import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/lib/result';
import {
  displayNameOf,
  hintFor,
  legalNameOf,
  normaliseIdentifier,
  validateIdentifier,
  validatePerson,
  yearsBetween,
} from '@/modules/platform/identity/domain/person';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('displayNameOf', () => {
  it('prefers a preferred name over the given name', () => {
    expect(
      displayNameOf({ title: 'Dr', firstName: 'Rabindranath', lastName: 'Sahoo', preferredName: 'Robi' }),
    ).toBe('Dr Robi Sahoo');
  });

  it('falls back to the given name when the preferred name is blank', () => {
    expect(displayNameOf({ firstName: 'Ananya', lastName: 'Mohapatra', preferredName: '  ' })).toBe(
      'Ananya Mohapatra',
    );
  });

  it('includes a middle name where one is recorded', () => {
    expect(displayNameOf({ firstName: 'Ananya', middleName: 'Rani', lastName: 'Mohapatra' })).toBe(
      'Ananya Rani Mohapatra',
    );
  });
});

describe('legalNameOf', () => {
  it('ignores the preferred name and the title', () => {
    expect(legalNameOf({ firstName: 'Rabindranath', middleName: null, lastName: 'Sahoo' })).toBe(
      'Rabindranath Sahoo',
    );
  });
});

describe('validateIdentifier', () => {
  it('accepts a well-formed Aadhaar and strips its spacing', () => {
    const result = validateIdentifier('AADHAAR', '2345 6789 0123');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toBe('234567890123');
  });

  it('rejects an Aadhaar of the wrong length', () => {
    const result = validateIdentifier('AADHAAR', '2345 6789');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('accepts a well-formed PAN and upper-cases it', () => {
    const result = validateIdentifier('PAN', 'abcde1234f');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toBe('ABCDE1234F');
  });

  it('rejects a PAN with digits in the letter positions', () => {
    expect(validateIdentifier('PAN', '12345ABCDE').ok).toBe(false);
  });

  it('accepts a passport of a letter followed by seven digits', () => {
    expect(validateIdentifier('PASSPORT', 'M1234567').ok).toBe(true);
    expect(validateIdentifier('PASSPORT', 'MM123456').ok).toBe(false);
  });

  it('does not guess at PF and ESI formats, which vary by establishment', () => {
    expect(validateIdentifier('PF', 'OR/CTC/0012345/000/0001234').ok).toBe(true);
    expect(validateIdentifier('ESI', '3100123456').ok).toBe(true);
  });

  it('rejects a blank value', () => {
    expect(validateIdentifier('PAN', '   ').ok).toBe(false);
  });
});

describe('normaliseIdentifier', () => {
  it('removes spaces and hyphens', () => {
    expect(normaliseIdentifier('AADHAAR', '2345-6789 0123')).toBe('234567890123');
  });
});

describe('hintFor', () => {
  it('keeps the last four characters of an Aadhaar', () => {
    expect(hintFor('AADHAAR', '234567890123')).toBe('0123');
  });

  it('keeps only three for a passport, which is shorter', () => {
    expect(hintFor('PASSPORT', 'M1234567')).toBe('567');
  });
});

describe('validatePerson', () => {
  const today = day('2026-07-27');

  it('accepts a minimal valid person', () => {
    expect(validatePerson({ firstName: 'Ananya', lastName: 'Mohapatra' }, today).ok).toBe(true);
  });

  it('requires a first and last name', () => {
    const result = validatePerson({ firstName: '  ', lastName: '' }, today);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.map((detail) => detail.field)).toEqual(['firstName', 'lastName']);
    }
  });

  it('rejects a date of birth in the future', () => {
    const result = validatePerson(
      { firstName: 'A', lastName: 'B', dateOfBirth: day('2030-01-01') },
      today,
    );
    expect(result.ok).toBe(false);
  });

  it('rejects an implausible age', () => {
    expect(validatePerson({ firstName: 'A', lastName: 'B', dateOfBirth: day('1890-01-01') }, today).ok).toBe(
      false,
    );
    expect(validatePerson({ firstName: 'A', lastName: 'B', dateOfBirth: day('2020-01-01') }, today).ok).toBe(
      false,
    );
  });

  it('accepts a plausible working age', () => {
    expect(validatePerson({ firstName: 'A', lastName: 'B', dateOfBirth: day('1988-04-17') }, today).ok).toBe(
      true,
    );
  });

  it('rejects a malformed email address', () => {
    expect(validatePerson({ firstName: 'A', lastName: 'B', personalEmail: 'not-an-email' }, today).ok).toBe(
      false,
    );
  });

  it('treats an absent email as valid', () => {
    expect(validatePerson({ firstName: 'A', lastName: 'B', personalEmail: null }, today).ok).toBe(true);
  });
});

describe('yearsBetween', () => {
  it('does not count a birthday that has not happened yet this year', () => {
    expect(yearsBetween(day('1988-12-31'), day('2026-07-27'))).toBe(37);
    expect(yearsBetween(day('1988-01-01'), day('2026-07-27'))).toBe(38);
  });

  it('counts the birthday itself', () => {
    expect(yearsBetween(day('1988-07-27'), day('2026-07-27'))).toBe(38);
  });
});
