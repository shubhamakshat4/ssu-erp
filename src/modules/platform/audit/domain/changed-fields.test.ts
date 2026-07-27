import { describe, expect, it } from 'vitest';

import { diffFields, fieldsOnCreate } from '@/modules/platform/audit/domain/changed-fields';

describe('diffFields', () => {
  it('records only the fields that actually changed', () => {
    const changes = diffFields(
      { firstName: 'Ananya', lastName: 'Mohapatra', city: 'Cuttack' },
      { firstName: 'Ananya', lastName: 'Sahoo', city: 'Cuttack' },
    );
    expect(Object.keys(changes)).toEqual(['lastName']);
    expect(changes.lastName).toEqual({ old: 'Mohapatra', new: 'Sahoo' });
  });

  it('ignores the bookkeeping columns that change on every write', () => {
    const changes = diffFields(
      { name: 'A', updatedAt: new Date('2026-01-01'), updatedBy: 'u1' },
      { name: 'A', updatedAt: new Date('2026-07-27'), updatedBy: 'u2' },
    );
    expect(changes).toEqual({});
  });

  it('records that a sensitive field changed without recording what it changed to', () => {
    const changes = diffFields(
      { dateOfBirth: new Date('1988-04-17') },
      { dateOfBirth: new Date('1988-04-18') },
      { sensitiveFields: ['dateOfBirth'] },
    );
    expect(changes.dateOfBirth).toEqual({ old: '[redacted]', new: '[redacted]' });
  });

  it('shows null rather than [redacted] when a sensitive field was previously empty', () => {
    const changes = diffFields({ pan: null }, { pan: 'ABCDE1234F' }, { sensitiveFields: ['pan'] });
    expect(changes.pan).toEqual({ old: null, new: '[redacted]' });
  });

  it('compares dates by value, not by identity', () => {
    const changes = diffFields(
      { startDate: new Date('2026-01-01') },
      { startDate: new Date('2026-01-01') },
    );
    expect(changes).toEqual({});
  });

  it('normalises undefined to null so an absent field is not reported as a change', () => {
    expect(diffFields({ middleName: undefined }, { middleName: null })).toEqual({});
  });

  it('detects a field appearing and a field disappearing', () => {
    const changes = diffFields({ a: 1 }, { b: 2 });
    expect(changes.a).toEqual({ old: 1, new: null });
    expect(changes.b).toEqual({ old: null, new: 2 });
  });

  it('honours an explicit ignore list', () => {
    expect(diffFields({ noise: 1 }, { noise: 2 }, { ignoreFields: ['noise'] })).toEqual({});
  });
});

describe('fieldsOnCreate', () => {
  it('records every field as a change from nothing', () => {
    const changes = fieldsOnCreate({ firstName: 'Ananya', middleName: null });
    expect(changes.firstName).toEqual({ old: null, new: 'Ananya' });
    // A field that was null at creation did not change from anything.
    expect(changes.middleName).toBeUndefined();
  });

  it('redacts sensitive values at creation too', () => {
    const changes = fieldsOnCreate({ aadhaar: '234567890123' }, { sensitiveFields: ['aadhaar'] });
    expect(changes.aadhaar).toEqual({ old: null, new: '[redacted]' });
  });
});
