import { describe, expect, it, vi } from 'vitest';

import { maskEntities, maskEntity, maskValue, REDACTED, type SensitivitySpec } from '@/lib/masking';

interface EmployeeView extends Record<string, unknown> {
  name: string;
  aadhaar: string | null;
  pan: string | null;
  bankAccount: string | null;
  ifsc: string | null;
  dateOfBirth: Date | null;
  grossSalary: string | null;
}

const SPEC: SensitivitySpec<EmployeeView> = {
  aadhaar: { kind: 'AADHAAR', unmaskPermission: 'identity.person.unmask' },
  pan: { kind: 'PAN', unmaskPermission: 'identity.person.unmask' },
  bankAccount: { kind: 'BANK_ACCOUNT', unmaskPermission: 'employee.bank.unmask' },
  ifsc: { kind: 'IFSC', unmaskPermission: 'employee.bank.unmask' },
  dateOfBirth: { kind: 'DATE_OF_BIRTH', unmaskPermission: 'identity.person.unmask' },
  grossSalary: { kind: 'MONEY', unmaskPermission: 'employee.compensation.unmask' },
};

const subject = (): EmployeeView => ({
  name: 'Ananya Mohapatra',
  aadhaar: '2345 6789 0123',
  pan: 'ABCDE1234F',
  bankAccount: '50100234567890',
  ifsc: 'HDFC0001234',
  dateOfBirth: new Date('1988-04-17T00:00:00.000Z'),
  grossSalary: '1450000.00',
});

describe('maskValue', () => {
  it('reveals only the last four digits of an aadhaar number', () => {
    expect(maskValue('AADHAAR', '2345 6789 0123')).toBe('••••••••0123');
  });

  it('reveals the bank branch prefix of an ifsc but not the account it belongs to', () => {
    expect(maskValue('IFSC', 'HDFC0001234')).toBe('HDFC•••••••');
  });

  it('reveals nothing at all for compensation, medical and POSH data', () => {
    expect(maskValue('MONEY', '1450000.00')).toBe(REDACTED);
    expect(maskValue('MEDICAL', 'fit to resume duty')).toBe(REDACTED);
    expect(maskValue('POSH', 'complaint reference 12')).toBe(REDACTED);
  });

  it('leaves absence alone — a null identifier is not sensitive', () => {
    expect(maskValue('PAN', null)).toBeNull();
    expect(maskValue('PAN', '')).toBeNull();
  });

  it('redacts entirely rather than revealing a value too short to partially mask', () => {
    expect(maskValue('BANK_ACCOUNT', '123')).toBe(REDACTED);
  });
});

describe('maskEntity', () => {
  it('masks every sensitive field when no context is supplied', () => {
    const masked = maskEntity(subject(), SPEC);
    expect(masked.name).toBe('Ananya Mohapatra');
    expect(masked.aadhaar).toBe('••••••••0123');
    expect(masked.pan).toBe('••••••234F');
    expect(masked.bankAccount).toBe('••••••••••7890');
    expect(masked.grossSalary).toBe(REDACTED);
  });

  it('reveals only the fields whose unmask permission the caller holds', () => {
    const masked = maskEntity(subject(), SPEC, {
      grantedPermissions: ['identity.person.unmask'],
    });
    expect(masked.aadhaar).toBe('2345 6789 0123');
    expect(masked.pan).toBe('ABCDE1234F');
    // A different permission governs bank details, and it was not granted.
    expect(masked.bankAccount).toBe('••••••••••7890');
    expect(masked.grossSalary).toBe(REDACTED);
  });

  it('reports each unmasked field so the caller can write the audit row', () => {
    const onUnmask = vi.fn();
    maskEntity(subject(), SPEC, { grantedPermissions: new Set(['identity.person.unmask']), onUnmask });

    expect(onUnmask).toHaveBeenCalledTimes(3);
    expect(onUnmask.mock.calls.map(([field]) => field).sort()).toEqual(['aadhaar', 'dateOfBirth', 'pan']);
  });

  it('reduces a date of birth to its year', () => {
    const masked = maskEntity(subject(), SPEC);
    expect(masked.dateOfBirth).toBe('••••-••-•• (1988)');
  });

  it('does not mutate the entity it was given', () => {
    const original = subject();
    maskEntity(original, SPEC);
    expect(original.aadhaar).toBe('2345 6789 0123');
  });

  it('leaves fields absent from the spec untouched', () => {
    const masked = maskEntity(subject(), {});
    expect(masked.aadhaar).toBe('2345 6789 0123');
  });
});

describe('maskEntities', () => {
  it('applies the same spec across a list response', () => {
    const masked = maskEntities([subject(), subject()], SPEC);
    expect(masked).toHaveLength(2);
    expect(masked.every((row) => row.grossSalary === REDACTED)).toBe(true);
  });
});
