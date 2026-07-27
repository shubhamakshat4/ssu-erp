import { describe, expect, it } from 'vitest';

import { parseCsv, toCsv, toRecord } from '@/modules/business/employee/domain/csv';
import {
  IMPORT_COLUMNS,
  probationEndFor,
  validateImport,
  type ImportReferenceData,
} from '@/modules/business/employee/domain/import';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day('2026-07-27');

const reference: ImportReferenceData = {
  orgUnitCodes: new Set(['DEPT-MGT', 'DEPT-FIN']),
  designationCodes: new Set(['ASST_PROF', 'PROFESSOR']),
  gradeCodes: new Set(['G06', 'G08']),
  locationCodes: new Set(['CAMPUS']),
  existingEmployeeNumbers: new Set(['EMP00001']),
  existingOfficialEmails: new Set(['taken@srisriuniversity.edu.in']),
};

function fileWith(rows: readonly (readonly string[])[]): string {
  return toCsv([...IMPORT_COLUMNS], rows);
}

/** A valid row, with the given overrides applied by column name. */
function row(overrides: Partial<Record<(typeof IMPORT_COLUMNS)[number], string>> = {}): string[] {
  const base: Record<string, string> = {
    first_name: 'Ananya',
    middle_name: '',
    last_name: 'Mohapatra',
    date_of_birth: '1992-04-17',
    gender: 'FEMALE',
    personal_email: 'ananya@example.com',
    personal_mobile: '9876543210',
    employee_number: '',
    employment_type: 'EMPLOYMENT',
    employment_category: 'REGULAR',
    cadre: 'TEACHING',
    date_of_joining: '2026-02-16',
    org_unit_code: 'DEPT-MGT',
    designation_code: 'ASST_PROF',
    grade_code: 'G06',
    location_code: '',
    official_email: '',
    employment_status: 'PROBATION',
    ...overrides,
  };
  return IMPORT_COLUMNS.map((column) => base[column] ?? '');
}

describe('parseCsv', () => {
  it('reads a simple file', () => {
    const parsed = parseCsv('a,b\n1,2\n3,4');
    expect(parsed.headers).toEqual(['a', 'b']);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.values).toEqual(['1', '2']);
  });

  it('numbers lines the way Excel does, counting the header', () => {
    const parsed = parseCsv('a\n1\n2');
    expect(parsed.rows.map((row) => row.lineNumber)).toEqual([2, 3]);
  });

  it('honours a quoted comma', () => {
    expect(parseCsv('a,b\n"Mohapatra, Ananya",x').rows[0]?.values).toEqual(['Mohapatra, Ananya', 'x']);
  });

  it('honours a doubled quote as one literal quote', () => {
    expect(parseCsv('a\n"She said ""hello"""').rows[0]?.values).toEqual(['She said "hello"']);
  });

  it('honours a newline inside a quoted field', () => {
    const parsed = parseCsv('a,b\n"line one\nline two",x');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.values[0]).toBe('line one\nline two');
  });

  it('accepts CRLF, which is what Excel on Windows writes', () => {
    expect(parseCsv('a,b\r\n1,2\r\n').rows[0]?.values).toEqual(['1', '2']);
  });

  it('strips a UTF-8 BOM, which would otherwise break the first column name', () => {
    expect(parseCsv('﻿first_name,last_name\nA,B').headers).toEqual(['first_name', 'last_name']);
  });

  it('handles a file with no trailing newline', () => {
    expect(parseCsv('a\n1').rows).toHaveLength(1);
  });

  it('ignores blank lines', () => {
    expect(parseCsv('a\n1\n\n2\n').rows).toHaveLength(2);
  });

  it('reads a short row as empty trailing columns', () => {
    expect(toRecord(['a', 'b', 'c'], { lineNumber: 2, values: ['1'] })).toEqual({ a: '1', b: '', c: '' });
  });
});

describe('validateImport — the acceptance criterion', () => {
  it('accepts a clean file and reports no errors', () => {
    const result = validateImport(parseCsv(fileWith([row(), row({ first_name: 'Bikash' })])), reference, TODAY);
    expect(result.errors).toEqual([]);
    expect(result.rows).toHaveLength(2);
  });

  it('reports exactly three errors in fifty rows, and identifies which lines', () => {
    const rows = Array.from({ length: 50 }, (_, index) => {
      if (index === 9) return row({ first_name: '' });
      if (index === 24) return row({ cadre: 'ACADEMIC' });
      if (index === 41) return row({ date_of_joining: '16-02-2026' });
      return row({ last_name: `Person${index}` });
    });

    const result = validateImport(parseCsv(fileWith(rows)), reference, TODAY);

    expect(result.totalRows).toBe(50);
    expect(result.errors).toHaveLength(3);
    // Line numbers as they appear in Excel: index 9 is the tenth row, line 11.
    expect(result.errors.map((error) => error.line)).toEqual([11, 26, 43]);
    expect(result.errors.map((error) => error.column)).toEqual([
      'first_name',
      'cadre',
      'date_of_joining',
    ]);
    // The 47 good rows are still returned so a preview can show them — but the
    // caller must write nothing while there is a single error.
    expect(result.rows).toHaveLength(47);
  });

  it('reports every problem on a row rather than stopping at the first', () => {
    const result = validateImport(
      parseCsv(fileWith([row({ first_name: '', cadre: 'WRONG', date_of_joining: 'nonsense' })])),
      reference,
      TODAY,
    );
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('rejects a file missing a required column, without reporting every row', () => {
    const headers = IMPORT_COLUMNS.filter((column) => column !== 'cadre');
    const csv = toCsv([...headers], [headers.map(() => 'x')]);
    const result = validateImport(parseCsv(csv), reference, TODAY);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.column).toBe('cadre');
  });
});

describe('validateImport — individual rules', () => {
  const check = (overrides: Parameters<typeof row>[0]) =>
    validateImport(parseCsv(fileWith([row(overrides)])), reference, TODAY).errors;

  it('rejects an unknown org unit code', () => {
    expect(check({ org_unit_code: 'DEPT-NOWHERE' })[0]?.message).toContain('organisation master');
  });

  it('rejects an unknown designation code', () => {
    expect(check({ designation_code: 'ARCHMAGE' })).toHaveLength(1);
  });

  it('accepts a blank optional code', () => {
    expect(check({ location_code: '', grade_code: '' })).toEqual([]);
  });

  it('rejects an employee number that already exists', () => {
    expect(check({ employee_number: 'EMP00001' })[0]?.message).toContain('already exists');
  });

  it('rejects an official email that already exists', () => {
    expect(check({ official_email: 'taken@srisriuniversity.edu.in' })[0]?.message).toContain('already exists');
  });

  it('rejects a duplicate employee number within the file itself', () => {
    // Two rows claiming one number would import as two people.
    const result = validateImport(
      parseCsv(fileWith([row({ employee_number: 'EMP99999' }), row({ employee_number: 'EMP99999' })])),
      reference,
      TODAY,
    );
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.message).toContain('duplicates line 2');
  });

  it('rejects a malformed email', () => {
    expect(check({ personal_email: 'not-an-email' })).toHaveLength(1);
  });

  it('rejects a date of birth on or after the joining date', () => {
    expect(check({ date_of_birth: '2026-02-16' })[0]?.message).toContain('before the joining date');
  });

  it('rejects a joining date more than a year ahead', () => {
    expect(check({ date_of_joining: '2028-01-01' })[0]?.message).toContain('a year in the future');
  });

  it('accepts a joining date in the recent past', () => {
    expect(check({ date_of_joining: '2020-01-01' })).toEqual([]);
  });

  it('defaults the employment status to probation when blank', () => {
    const result = validateImport(parseCsv(fileWith([row({ employment_status: '' })])), reference, TODAY);
    expect(result.rows[0]?.employmentStatus).toBe('PROBATION');
  });

  it('upper-cases codes so the file is not case-sensitive to type', () => {
    const result = validateImport(
      parseCsv(fileWith([row({ cadre: 'teaching', org_unit_code: 'dept-mgt' })])),
      reference,
      TODAY,
    );
    expect(result.errors).toEqual([]);
    expect(result.rows[0]?.cadre).toBe('TEACHING');
  });
});

describe('probationEndFor — ASM-16', () => {
  it('ends six months later, on the day before the anniversary', () => {
    expect(probationEndFor(day('2026-01-01')).toISOString().slice(0, 10)).toBe('2026-06-30');
  });

  it('handles a mid-month joining date', () => {
    expect(probationEndFor(day('2026-02-16')).toISOString().slice(0, 10)).toBe('2026-08-15');
  });

  it('accepts an extended probation of nine months', () => {
    expect(probationEndFor(day('2026-01-01'), 9).toISOString().slice(0, 10)).toBe('2026-09-30');
  });

  it('crosses a year boundary', () => {
    expect(probationEndFor(day('2026-10-01')).toISOString().slice(0, 10)).toBe('2027-03-31');
  });
});
