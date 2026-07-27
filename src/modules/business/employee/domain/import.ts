/**
 * Bulk import validation. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * The acceptance criterion is exact: fifty rows with three deliberate errors
 * must report exactly those three and write nothing. So validation is a
 * separate pass over the whole file that returns *every* problem with its line
 * number — not a loop that writes until it trips. An import that half-succeeds
 * leaves HR reconciling by hand, which is worse than one that refuses.
 */
import { toCalendarDay } from '@/lib/effective-dating';
import { toRecord, type CsvRow, type ParsedCsv } from '@/modules/business/employee/domain/csv';

/** The template's columns, in order. Downloaded, filled in, uploaded. */
export const IMPORT_COLUMNS = [
  'first_name',
  'middle_name',
  'last_name',
  'date_of_birth',
  'gender',
  'personal_email',
  'personal_mobile',
  'employee_number',
  'employment_type',
  'employment_category',
  'cadre',
  'date_of_joining',
  'org_unit_code',
  'designation_code',
  'grade_code',
  'location_code',
  'official_email',
  'employment_status',
] as const;

export const REQUIRED_COLUMNS = [
  'first_name',
  'last_name',
  'employment_type',
  'employment_category',
  'cadre',
  'date_of_joining',
] as const;

export interface ImportRowError {
  /** 1-based line number as it appears in Excel, header included. */
  readonly line: number;
  readonly column: string | null;
  readonly message: string;
}

export interface ImportRow {
  readonly line: number;
  readonly firstName: string;
  readonly middleName: string | null;
  readonly lastName: string;
  readonly dateOfBirth: Date | null;
  readonly gender: string | null;
  readonly personalEmail: string | null;
  readonly personalMobile: string | null;
  readonly employeeNumber: string | null;
  readonly employmentType: string;
  readonly employmentCategory: string;
  readonly cadre: string;
  readonly dateOfJoining: Date;
  readonly orgUnitCode: string | null;
  readonly designationCode: string | null;
  readonly gradeCode: string | null;
  readonly locationCode: string | null;
  readonly officialEmail: string | null;
  readonly employmentStatus: string;
}

export interface ImportValidation {
  readonly rows: readonly ImportRow[];
  readonly errors: readonly ImportRowError[];
  readonly totalRows: number;
}

const TYPES = ['EMPLOYMENT', 'CONTRACT', 'GUEST_ENGAGEMENT'];
const CATEGORIES = [
  'REGULAR',
  'CONTRACT',
  'CONSULTANT',
  'GUEST_FACULTY',
  'VISITING_PROFESSOR',
  'PROFESSOR_OF_PRACTICE',
  'HONORARY',
  'COLLABORATOR',
];
const CADRES = ['TEACHING', 'NON_TEACHING'];
const GENDERS = ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'];
const STATUSES = ['PROBATION', 'CONFIRMED', 'PROBATION_EXTENDED', 'NOTICE_PERIOD', 'SUSPENDED'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string): Date | null {
  if (!DATE.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Known codes the file may reference, so an unknown one is caught before writing. */
export interface ImportReferenceData {
  readonly orgUnitCodes: ReadonlySet<string>;
  readonly designationCodes: ReadonlySet<string>;
  readonly gradeCodes: ReadonlySet<string>;
  readonly locationCodes: ReadonlySet<string>;
  readonly existingEmployeeNumbers: ReadonlySet<string>;
  readonly existingOfficialEmails: ReadonlySet<string>;
}

/**
 * Validates a whole file and returns every problem.
 *
 * Rows that pass are returned alongside the errors so the caller can show a
 * preview — but the caller must write nothing while `errors` is non-empty.
 */
export function validateImport(
  parsed: ParsedCsv,
  reference: ImportReferenceData,
  today: Date = new Date(),
): ImportValidation {
  const errors: ImportRowError[] = [];
  const rows: ImportRow[] = [];

  for (const column of REQUIRED_COLUMNS) {
    if (!parsed.headers.includes(column)) {
      errors.push({ line: 1, column, message: `the template's ${column} column is missing` });
    }
  }
  if (errors.length > 0) return { rows: [], errors, totalRows: parsed.rows.length };

  // Duplicates *within the file* matter as much as clashes with existing data:
  // two rows claiming one employee number would import as two people.
  const seenEmployeeNumbers = new Map<string, number>();
  const seenOfficialEmails = new Map<string, number>();

  for (const row of parsed.rows) {
    const record = toRecord(parsed.headers, row);
    const rowErrors = validateRow(record, row, reference, today, seenEmployeeNumbers, seenOfficialEmails);

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    rows.push(buildRow(record, row.lineNumber));
  }

  return { rows, errors, totalRows: parsed.rows.length };
}

function validateRow(
  record: Record<string, string>,
  row: CsvRow,
  reference: ImportReferenceData,
  today: Date,
  seenEmployeeNumbers: Map<string, number>,
  seenOfficialEmails: Map<string, number>,
): ImportRowError[] {
  const errors: ImportRowError[] = [];
  const at = (column: string, message: string): void => {
    errors.push({ line: row.lineNumber, column, message });
  };

  if (record.first_name?.trim() === '') at('first_name', 'is required');
  if (record.last_name?.trim() === '') at('last_name', 'is required');

  const type = record.employment_type?.toUpperCase() ?? '';
  if (!TYPES.includes(type)) at('employment_type', `must be one of ${TYPES.join(', ')}`);

  const category = record.employment_category?.toUpperCase() ?? '';
  if (!CATEGORIES.includes(category)) at('employment_category', `must be one of ${CATEGORIES.join(', ')}`);

  const cadre = record.cadre?.toUpperCase() ?? '';
  if (!CADRES.includes(cadre)) at('cadre', `must be TEACHING or NON_TEACHING`);

  const joining = parseDate(record.date_of_joining ?? '');
  if (joining === null) {
    at('date_of_joining', 'must be a date in YYYY-MM-DD form');
  } else if (toCalendarDay(joining).getTime() > toCalendarDay(today).getTime() + 365 * 86_400_000) {
    at('date_of_joining', 'is more than a year in the future');
  }

  const dob = record.date_of_birth ?? '';
  if (dob !== '') {
    const parsed = parseDate(dob);
    if (parsed === null) at('date_of_birth', 'must be a date in YYYY-MM-DD form');
    else if (joining !== null && parsed.getTime() >= joining.getTime()) {
      at('date_of_birth', 'must be before the joining date');
    }
  }

  const gender = record.gender?.toUpperCase() ?? '';
  if (gender !== '' && !GENDERS.includes(gender)) at('gender', `must be one of ${GENDERS.join(', ')}`);

  const status = record.employment_status?.toUpperCase() ?? '';
  if (status !== '' && !STATUSES.includes(status)) {
    at('employment_status', `must be one of ${STATUSES.join(', ')}`);
  }

  for (const [column, value] of [
    ['personal_email', record.personal_email ?? ''],
    ['official_email', record.official_email ?? ''],
  ] as const) {
    if (value !== '' && !EMAIL.test(value)) at(column, 'is not a valid email address');
  }

  // Codes must already exist. Importing a department that is not in the
  // organisation master would create staff nobody can find.
  const codeChecks: [string, string, ReadonlySet<string>][] = [
    ['org_unit_code', record.org_unit_code ?? '', reference.orgUnitCodes],
    ['designation_code', record.designation_code ?? '', reference.designationCodes],
    ['grade_code', record.grade_code ?? '', reference.gradeCodes],
    ['location_code', record.location_code ?? '', reference.locationCodes],
  ];
  for (const [column, value, known] of codeChecks) {
    if (value !== '' && !known.has(value.toUpperCase())) {
      at(column, `${value} is not a code in the organisation master`);
    }
  }

  const employeeNumber = record.employee_number ?? '';
  if (employeeNumber !== '') {
    if (reference.existingEmployeeNumbers.has(employeeNumber)) {
      at('employee_number', `${employeeNumber} already exists in the system`);
    }
    const earlier = seenEmployeeNumbers.get(employeeNumber);
    if (earlier !== undefined) at('employee_number', `duplicates line ${earlier} in this file`);
    else seenEmployeeNumbers.set(employeeNumber, row.lineNumber);
  }

  const officialEmail = record.official_email ?? '';
  if (officialEmail !== '') {
    if (reference.existingOfficialEmails.has(officialEmail.toLowerCase())) {
      at('official_email', `${officialEmail} already exists in the system`);
    }
    const earlier = seenOfficialEmails.get(officialEmail.toLowerCase());
    if (earlier !== undefined) at('official_email', `duplicates line ${earlier} in this file`);
    else seenOfficialEmails.set(officialEmail.toLowerCase(), row.lineNumber);
  }

  return errors;
}

function buildRow(record: Record<string, string>, line: number): ImportRow {
  const blank = (value: string | undefined): string | null =>
    value === undefined || value.trim() === '' ? null : value.trim();

  return {
    line,
    firstName: (record.first_name ?? '').trim(),
    middleName: blank(record.middle_name),
    lastName: (record.last_name ?? '').trim(),
    dateOfBirth: parseDate(record.date_of_birth ?? ''),
    gender: blank(record.gender)?.toUpperCase() ?? null,
    personalEmail: blank(record.personal_email),
    personalMobile: blank(record.personal_mobile),
    employeeNumber: blank(record.employee_number),
    employmentType: (record.employment_type ?? '').toUpperCase(),
    employmentCategory: (record.employment_category ?? '').toUpperCase(),
    cadre: (record.cadre ?? '').toUpperCase(),
    dateOfJoining: parseDate(record.date_of_joining ?? '') as Date,
    orgUnitCode: blank(record.org_unit_code)?.toUpperCase() ?? null,
    designationCode: blank(record.designation_code)?.toUpperCase() ?? null,
    gradeCode: blank(record.grade_code)?.toUpperCase() ?? null,
    locationCode: blank(record.location_code)?.toUpperCase() ?? null,
    officialEmail: blank(record.official_email),
    employmentStatus: blank(record.employment_status)?.toUpperCase() ?? 'PROBATION',
  };
}

/**
 * Probation end, six months from joining, extendable once by three (ASM-16).
 *
 * A configuration value expressed as a default, not a policy statement: the
 * leave policy never mentions probation, and ASM-16 is the development team's
 * assumption. It matters because earned leave becomes available on
 * confirmation.
 */
export function probationEndFor(dateOfJoining: Date, probationMonths = 6): Date {
  const start = toCalendarDay(dateOfJoining);
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + probationMonths, start.getUTCDate()),
  );
  // The day before the anniversary: six months' probation from 1 January ends
  // on 30 June, not 1 July.
  return new Date(end.getTime() - 86_400_000);
}

/** The downloadable template's single example row. */
export const TEMPLATE_EXAMPLE: readonly string[] = [
  'Ananya',
  'Rani',
  'Mohapatra',
  '1992-04-17',
  'FEMALE',
  'ananya.example@gmail.com',
  '9876543210',
  '',
  'EMPLOYMENT',
  'REGULAR',
  'TEACHING',
  '2026-02-16',
  'DEPT-MGT',
  'ASST_PROF',
  'G06',
  '',
  'ananya.mohapatra@srisriuniversity.edu.in',
  'PROBATION',
];
