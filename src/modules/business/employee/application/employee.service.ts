import { decrypt, encrypt } from '@/lib/crypto';
import { toCalendarDay } from '@/lib/effective-dating';
import { events } from '@/lib/events';
import { maskValue } from '@/lib/masking';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction } from '@/lib/unit-of-work';
import { parseCsv, toCsv } from '@/modules/business/employee/domain/csv';
import {
  IMPORT_COLUMNS,
  TEMPLATE_EXAMPLE,
  probationEndFor,
  validateImport,
  type ImportRowError,
  type ImportValidation,
} from '@/modules/business/employee/domain/import';
import {
  findProbationsDue,
  findProfileByAffiliation,
  findProfilesByAffiliations,
  insertCorrectionRequest,
  insertProfile,
  listCorrectionRequests,
  loadImportUniqueness,
  resolveCorrectionRequest,
  updateProfile,
} from '@/modules/business/employee/infrastructure/employee.repository';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import {
  createAffiliation,
  getAffiliation,
  getAssignmentHistory,
  resolveStatusAsOf,
  searchAffiliations,
  type AffiliationView,
  type Cadre,
  type EmploymentCategory,
} from '@/modules/platform/affiliation/api';
import { fieldsOnCreate, recordAudit, recordUnmask, type AuditEntry } from '@/modules/platform/audit/api';
import { createPerson, getPersonSummaries } from '@/modules/platform/identity/api';
import { getDesignations, getGrades, getLocations, getOrganisationChoices } from '@/modules/platform/organisation/api';


const ENTITY_PROFILE = 'employee_profile';
const ENTITY_CORRECTION = 'profile_correction_request';

export interface EmployeeSummary {
  readonly affiliationId: string;
  readonly personId: string;
  readonly displayName: string;
  readonly universityId: string;
  readonly employeeNumber: string | null;
  readonly cadre: Cadre;
  readonly employmentCategory: EmploymentCategory;
  readonly affiliationStatus: AffiliationView['status'];
  readonly orgUnitId: string | null;
  readonly designationId: string | null;
  readonly dateOfJoining: Date | null;
  readonly officialEmail: string | null;
}

export interface EmployeeProfileView {
  readonly id: string;
  readonly affiliationId: string;
  readonly officialEmail: string | null;
  readonly officialMobile: string | null;
  readonly dateOfJoining: Date;
  readonly confirmationDate: Date | null;
  readonly probationEndDate: Date | null;
  readonly emergencyContactName: string | null;
  readonly emergencyContactPhone: string | null;
  /** Masked unless the caller holds employee.bank.unmask. */
  readonly bankAccount: string | null;
  readonly ifsc: string | null;
  readonly bankMasked: boolean;
}

export interface EmployeeSearchInput {
  readonly cadre?: Cadre;
  readonly employmentCategory?: EmploymentCategory;
  readonly orgUnitId?: string;
  readonly designationId?: string;
  readonly status?: AffiliationView['status'];
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * The employee list.
 *
 * Assembled from three modules by id rather than by a join: identity owns the
 * name, affiliation owns the employment, and this module owns the profile.
 * Three queries, joined in memory — not one query across three modules' tables
 * (CLAUDE.md §2.3 rule 3).
 */
export async function searchEmployees(
  actor: Actor,
  input: EmployeeSearchInput = {},
): Promise<Result<readonly EmployeeSummary[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_READ);
  if (isErr(allowed)) return allowed;

  const affiliations = await searchAffiliations(actor, {
    ...(input.cadre !== undefined ? { cadre: input.cadre } : {}),
    ...(input.employmentCategory !== undefined ? { employmentCategory: input.employmentCategory } : {}),
    ...(input.orgUnitId !== undefined ? { orgUnitId: input.orgUnitId } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 100,
  });
  if (isErr(affiliations)) return affiliations;

  const rows = affiliations.data.data;
  if (rows.length === 0) return ok([]);

  const [people, profiles] = await Promise.all([
    getPersonSummaries(actor, [...new Set(rows.map((row) => row.personId))]),
    findProfilesByAffiliations(rows.map((row) => row.id)),
  ]);
  if (isErr(people)) return people;

  const personById = new Map(people.data.map((person) => [person.id, person]));
  const profileByAffiliation = new Map(profiles.map((profile) => [profile.affiliationId, profile]));

  const summaries: EmployeeSummary[] = [];
  for (const affiliation of rows) {
    const person = personById.get(affiliation.personId);
    if (person === undefined) continue;

    const assignments = await getAssignmentHistory(actor, affiliation.id);
    const current = isErr(assignments)
      ? undefined
      : assignments.data.find((row) => row.assignmentType === 'PRIMARY' && row.effectiveTo === null);

    // The designation filter is applied here rather than in the query because
    // designation lives on the assignment, which the affiliation module owns.
    if (input.designationId !== undefined && current?.designationId !== input.designationId) continue;

    const profile = profileByAffiliation.get(affiliation.id);

    summaries.push({
      affiliationId: affiliation.id,
      personId: person.id,
      displayName: person.displayName,
      universityId: person.universityId,
      employeeNumber: affiliation.employeeNumber,
      cadre: affiliation.cadre,
      employmentCategory: affiliation.employmentCategory,
      affiliationStatus: affiliation.status,
      orgUnitId: current?.orgUnitId ?? null,
      designationId: current?.designationId ?? null,
      dateOfJoining: profile?.dateOfJoining ?? affiliation.startDate,
      officialEmail: profile?.officialEmail ?? null,
    });
  }

  return ok(summaries);
}

export async function getEmployeeProfile(
  actor: Actor,
  affiliationId: string,
): Promise<Result<EmployeeProfileView | null>> {
  const affiliation = await getAffiliation(actor, affiliationId);
  if (isErr(affiliation)) return affiliation;

  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_READ);
  if (isErr(allowed)) return allowed;

  const profile = await findProfileByAffiliation(affiliationId);
  if (profile === null) return ok(null);

  const canUnmask = actor.permissions.has(PERMISSIONS.EMPLOYEE_BANK_UNMASK);
  if (canUnmask && profile.bankAccountEncrypted !== null) {
    await recordUnmask(actor, ENTITY_PROFILE, profile.id, ['bankAccount', 'ifsc']);
  }

  return ok({
    id: profile.id,
    affiliationId: profile.affiliationId,
    officialEmail: profile.officialEmail,
    officialMobile: profile.officialMobile,
    dateOfJoining: profile.dateOfJoining,
    confirmationDate: profile.confirmationDate,
    probationEndDate: profile.probationEndDate,
    emergencyContactName: profile.emergencyContactName,
    emergencyContactPhone: profile.emergencyContactPhone,
    bankAccount: renderSensitive(profile.bankAccountEncrypted, profile.bankAccountHint, 'BANK_ACCOUNT', canUnmask),
    ifsc: renderSensitive(profile.ifscEncrypted, profile.ifscHint, 'IFSC', canUnmask),
    bankMasked: !canUnmask,
  });
}

function renderSensitive(
  ciphertext: string | null,
  hint: string | null,
  kind: 'BANK_ACCOUNT' | 'IFSC',
  canUnmask: boolean,
): string | null {
  if (ciphertext === null) return null;
  if (!canUnmask) return maskValue(kind, `••••••${hint ?? ''}`);

  const plain = decrypt(ciphertext);
  return plain.ok ? plain.data : 'unreadable — encryption key mismatch';
}

// ---------------------------------------------------------------------------
// Create employee
// ---------------------------------------------------------------------------

export interface CreateEmployeeInput {
  readonly firstName: string;
  readonly middleName?: string | null;
  readonly lastName: string;
  readonly dateOfBirth?: Date | null;
  readonly gender?: 'MALE' | 'FEMALE' | 'OTHER' | 'UNDISCLOSED' | null;
  readonly personalEmail?: string | null;
  readonly personalMobile?: string | null;

  readonly type: 'EMPLOYMENT' | 'CONTRACT' | 'GUEST_ENGAGEMENT';
  readonly employmentCategory: EmploymentCategory;
  readonly cadre: Cadre;
  readonly dateOfJoining: Date;
  readonly endDate?: Date | null;
  readonly employeeNumber?: string | null;
  readonly legalEntityId?: string | null;
  readonly initialStatus?: 'PROBATION' | 'CONFIRMED' | 'PROBATION_EXTENDED';

  readonly orgUnitId?: string | null;
  readonly designationId?: string | null;
  readonly gradeId?: string | null;
  readonly costCenterId?: string | null;
  readonly locationId?: string | null;
  readonly reportsToAffiliationId?: string | null;

  readonly officialEmail?: string | null;
  readonly officialMobile?: string | null;
  readonly emergencyContactName?: string | null;
  readonly emergencyContactPhone?: string | null;
  readonly bankAccount?: string | null;
  readonly ifsc?: string | null;
}

export interface CreatedEmployee {
  readonly personId: string;
  readonly affiliationId: string;
  readonly profileId: string;
  readonly universityId: string;
  readonly employeeNumber: string | null;
}

/**
 * The create-employee wizard: person → affiliation → assignment → profile.
 *
 * Publishes `affiliation.employment.started`. The initial leave credit is *not*
 * performed here: crediting leave is business/leave's job, and business modules
 * do not call each other (CLAUDE.md §2.3 rule 5). Phase 11 subscribes to that
 * event and credits pro-rated per ASM-18.
 */
export async function createEmployee(
  actor: Actor,
  input: CreateEmployeeInput,
): Promise<Result<CreatedEmployee>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_CREATE);
  if (isErr(allowed)) return allowed;

  // Encryption before the transaction opens: CPU work inside one holds a
  // connection for no reason.
  const bank = input.bankAccount == null || input.bankAccount === '' ? null : input.bankAccount.trim();
  const ifsc = input.ifsc == null || input.ifsc === '' ? null : input.ifsc.trim().toUpperCase();
  const bankCipher = bank === null ? null : encrypt(bank);
  const ifscCipher = ifsc === null ? null : encrypt(ifsc);

  const person = await createPerson(actor, {
    firstName: input.firstName,
    middleName: input.middleName ?? null,
    lastName: input.lastName,
    dateOfBirth: input.dateOfBirth ?? null,
    gender: input.gender ?? null,
    personalEmail: input.personalEmail ?? null,
    personalMobile: input.personalMobile ?? null,
  });
  if (isErr(person)) return person;

  const affiliation = await createAffiliation(actor, {
    personId: person.data.id,
    type: input.type,
    employmentCategory: input.employmentCategory,
    cadre: input.cadre,
    startDate: input.dateOfJoining,
    endDate: input.endDate ?? null,
    employeeNumber: input.employeeNumber ?? null,
    legalEntityId: input.legalEntityId ?? null,
    initialStatus: input.initialStatus ?? 'PROBATION',
    initialAssignment: {
      assignmentType: 'PRIMARY',
      orgUnitId: input.orgUnitId ?? null,
      designationId: input.designationId ?? null,
      gradeId: input.gradeId ?? null,
      costCenterId: input.costCenterId ?? null,
      locationId: input.locationId ?? null,
      reportsToAffiliationId: input.reportsToAffiliationId ?? null,
    },
  });
  if (isErr(affiliation)) return affiliation;

  const created = await withTransaction(async (tx) => {
    const profile = await insertProfile(
      {
        affiliationId: affiliation.data.id,
        officialEmail: input.officialEmail ?? null,
        officialMobile: input.officialMobile ?? null,
        dateOfJoining: toCalendarDay(input.dateOfJoining),
        confirmationDate:
          input.initialStatus === 'CONFIRMED' ? toCalendarDay(input.dateOfJoining) : null,
        probationEndDate:
          input.initialStatus === 'CONFIRMED' ? null : probationEndFor(input.dateOfJoining),
        emergencyContactName: input.emergencyContactName ?? null,
        emergencyContactPhone: input.emergencyContactPhone ?? null,
        bankAccountEncrypted: bankCipher,
        bankAccountHint: bank === null ? null : bank.slice(-4),
        ifscEncrypted: ifscCipher,
        ifscHint: ifsc === null ? null : ifsc.slice(0, 4),
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_PROFILE,
          entityId: profile.id,
          action: 'CREATE',
          // Bank details never enter the audit log in the clear.
          changedFields: fieldsOnCreate(profile, {
            sensitiveFields: ['bankAccountEncrypted', 'ifscEncrypted'],
          }),
        },
      ],
      tx,
    );

    return ok({
      personId: person.data.id,
      affiliationId: affiliation.data.id,
      profileId: profile.id,
      universityId: person.data.universityId,
      employeeNumber: affiliation.data.employeeNumber,
    });
  });

  if (isErr(created)) return created;

  // Published after the writes commit. Phase 11 subscribes and credits the
  // initial leave, pro-rated per ASM-18.
  await events.publish(
    'affiliation.employment.started',
    { affiliationId: affiliation.data.id, personId: person.data.id },
    { actorAffiliationId: actor.affiliationId },
  );

  return created;
}

// ---------------------------------------------------------------------------
// Bulk import
// ---------------------------------------------------------------------------

export function importTemplateCsv(): string {
  return toCsv([...IMPORT_COLUMNS], [TEMPLATE_EXAMPLE]);
}

export interface ImportPreview extends ImportValidation {
  readonly canCommit: boolean;
}

/**
 * Validates an upload without writing anything.
 *
 * Two phases by design: validate the whole file and report every problem, then
 * commit only if there were none. An import that half-succeeds leaves HR
 * reconciling by hand, which is worse than one that refuses outright.
 */
export async function validateEmployeeImport(actor: Actor, csv: string): Promise<Result<ImportPreview>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_IMPORT);
  if (isErr(allowed)) return allowed;

  const reference = await loadImportReference(actor);
  if (isErr(reference)) return reference;

  const validation = validateImport(parseCsv(csv), reference.data);
  return ok({ ...validation, canCommit: validation.errors.length === 0 && validation.rows.length > 0 });
}

async function loadImportReference(actor: Actor) {
  const [choices, designations, grades, locations, uniqueness] = await Promise.all([
    getOrganisationChoices(actor),
    getDesignations(actor, true),
    getGrades(actor, true),
    getLocations(actor),
    loadImportUniqueness(),
  ]);

  if (isErr(choices)) return choices;
  if (isErr(designations)) return designations;
  if (isErr(grades)) return grades;
  if (isErr(locations)) return locations;

  // Codes rather than ids: a spreadsheet filled in by hand cannot carry UUIDs.
  const { db } = await import('@/lib/db');
  const units = await db.orgUnit.findMany({ where: { deletedAt: null }, select: { code: true } });

  return ok({
    orgUnitCodes: new Set(units.map((unit) => unit.code.toUpperCase())),
    designationCodes: new Set(designations.data.map((row) => row.code.toUpperCase())),
    gradeCodes: new Set(grades.data.map((row) => row.code.toUpperCase())),
    locationCodes: new Set(locations.data.map((row) => row.code.toUpperCase())),
    existingEmployeeNumbers: uniqueness.employeeNumbers,
    existingOfficialEmails: uniqueness.officialEmails,
  });
}

export interface ImportOutcome {
  readonly created: number;
  readonly errors: readonly ImportRowError[];
}

/**
 * Commits a validated import.
 *
 * Re-validates first. The file was checked when it was uploaded; somebody may
 * have created a clashing employee number in between, and committing on a stale
 * validation is how a bulk import writes a duplicate.
 */
export async function commitEmployeeImport(actor: Actor, csv: string): Promise<Result<ImportOutcome>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_IMPORT);
  if (isErr(allowed)) return allowed;

  const preview = await validateEmployeeImport(actor, csv);
  if (isErr(preview)) return preview;

  if (preview.data.errors.length > 0) {
    return err(
      ERROR_CODES.VALIDATION_FAILED,
      `${preview.data.errors.length} row${preview.data.errors.length === 1 ? '' : 's'} still need correcting. Nothing has been written.`,
      preview.data.errors.slice(0, 20).map((error) => ({
        field: error.column ?? undefined,
        message: `line ${error.line}: ${error.message}`,
      })),
    );
  }

  const codes = await loadCodeMaps(actor);
  if (isErr(codes)) return codes;

  let created = 0;
  for (const row of preview.data.rows) {
    const result = await createEmployee(actor, {
      firstName: row.firstName,
      middleName: row.middleName,
      lastName: row.lastName,
      dateOfBirth: row.dateOfBirth,
      gender: row.gender as CreateEmployeeInput['gender'],
      personalEmail: row.personalEmail,
      personalMobile: row.personalMobile,
      type: row.employmentType as CreateEmployeeInput['type'],
      employmentCategory: row.employmentCategory as EmploymentCategory,
      cadre: row.cadre as Cadre,
      dateOfJoining: row.dateOfJoining,
      employeeNumber: row.employeeNumber,
      legalEntityId: codes.data.legalEntityId,
      initialStatus: row.employmentStatus as CreateEmployeeInput['initialStatus'],
      orgUnitId: row.orgUnitCode === null ? null : (codes.data.orgUnits.get(row.orgUnitCode) ?? null),
      designationId:
        row.designationCode === null ? null : (codes.data.designations.get(row.designationCode) ?? null),
      gradeId: row.gradeCode === null ? null : (codes.data.grades.get(row.gradeCode) ?? null),
      locationId: row.locationCode === null ? null : (codes.data.locations.get(row.locationCode) ?? null),
      officialEmail: row.officialEmail,
    });

    // Validation passed, so a failure here is unexpected. Reported with its
    // line number rather than swallowed, and the rows already written stay —
    // stopping mid-file is exactly what the two-phase design exists to avoid,
    // and it can only happen if the data changed under us.
    if (isErr(result)) {
      return err(
        ERROR_CODES.INTERNAL_ERROR,
        `Line ${row.line} failed after validation passed: ${result.error.message}. ${created} employees were created before it.`,
      );
    }
    created += 1;
  }

  return ok({ created, errors: [] });
}

async function loadCodeMaps(actor: Actor) {
  const { db } = await import('@/lib/db');
  const [units, designations, grades, locations, entity] = await Promise.all([
    db.orgUnit.findMany({ where: { deletedAt: null }, select: { id: true, code: true } }),
    getDesignations(actor, true),
    getGrades(actor, true),
    getLocations(actor),
    db.legalEntity.findFirst({ where: { deletedAt: null }, select: { id: true } }),
  ]);

  if (isErr(designations)) return designations;
  if (isErr(grades)) return grades;
  if (isErr(locations)) return locations;

  return ok({
    orgUnits: new Map(units.map((unit) => [unit.code.toUpperCase(), unit.id])),
    designations: new Map(designations.data.map((row) => [row.code.toUpperCase(), row.id])),
    grades: new Map(grades.data.map((row) => [row.code.toUpperCase(), row.id])),
    locations: new Map(locations.data.map((row) => [row.code.toUpperCase(), row.id])),
    legalEntityId: entity?.id ?? null,
  });
}

// ---------------------------------------------------------------------------
// Self-service and corrections
// ---------------------------------------------------------------------------

export interface CorrectionRequestInput {
  readonly personId: string;
  readonly affiliationId?: string | null;
  readonly fieldKey: string;
  readonly currentValue?: string | null;
  readonly requestedValue: string;
  readonly reason?: string | null;
}

/**
 * An employee asking HR to correct their record.
 *
 * Self-service is read-only: letting people edit their own joining date or bank
 * details would put the two things payroll depends on outside HR's control. A
 * correction is a request with a trail.
 */
export async function requestCorrection(
  actor: Actor,
  input: CorrectionRequestInput,
): Promise<Result<string>> {
  if (actor.personId !== input.personId) {
    const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_UPDATE);
    if (isErr(allowed)) return allowed;
  }

  if (input.requestedValue.trim().length === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'Say what the value should be.', [
      { field: 'requestedValue', message: 'is required' },
    ]);
  }

  return withTransaction(async (tx) => {
    const row = await insertCorrectionRequest(
      {
        personId: input.personId,
        affiliationId: input.affiliationId ?? null,
        fieldKey: input.fieldKey,
        currentValue: input.currentValue ?? null,
        requestedValue: input.requestedValue.trim(),
        reason: input.reason ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    const entries: AuditEntry[] = [
      { entityType: ENTITY_CORRECTION, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) },
    ];
    await recordAudit(actor, entries, tx);
    return ok(row.id);
  });
}

export async function getCorrectionRequests(
  actor: Actor,
  options: { personId?: string; pendingOnly?: boolean } = {},
) {
  // Somebody may always read their own; reading others' needs the permission.
  if (options.personId === undefined || options.personId !== actor.personId) {
    const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_READ);
    if (isErr(allowed)) return allowed;
  }
  return ok(await listCorrectionRequests(options));
}

export async function resolveCorrection(
  actor: Actor,
  id: string,
  status: 'ACCEPTED' | 'REJECTED',
  note: string | null,
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_UPDATE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const row = await resolveCorrectionRequest(id, status, note, actor.userAccountId, tx);
    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_CORRECTION,
          entityId: row.id,
          action: 'UPDATE',
          changedFields: { status: { old: 'PENDING', new: status } },
        },
      ],
      tx,
    );
    return ok(undefined);
  });
}

// ---------------------------------------------------------------------------
// Confirmation and probation
// ---------------------------------------------------------------------------

/**
 * Records confirmation on the profile.
 *
 * The employment *status* is changed by the affiliation module; this records
 * the date, which the leave rules read to decide when earned leave accrued
 * during probation becomes available (ASM-16).
 */
export async function recordConfirmation(
  actor: Actor,
  affiliationId: string,
  confirmationDate: Date,
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_UPDATE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const profile = await findProfileByAffiliation(affiliationId, tx);
    if (profile === null) return err(ERROR_CODES.NOT_FOUND, 'No employee profile for that affiliation.');

    if (toCalendarDay(confirmationDate).getTime() < toCalendarDay(profile.dateOfJoining).getTime()) {
      return err(ERROR_CODES.PERIOD_INVALID, 'Confirmation cannot precede the joining date.', [
        { field: 'confirmationDate', message: `joined ${profile.dateOfJoining.toISOString().slice(0, 10)}` },
      ]);
    }

    await updateProfile(
      profile.id,
      { confirmationDate: toCalendarDay(confirmationDate), updatedBy: actor.userAccountId },
      tx,
    );

    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_PROFILE,
          entityId: profile.id,
          action: 'UPDATE',
          changedFields: {
            confirmationDate: { old: profile.confirmationDate, new: confirmationDate.toISOString() },
          },
        },
      ],
      tx,
    );
    return ok(undefined);
  });
}

/** Probation reviews falling due. Drives `affiliation.probationCheck`. */
export async function getProbationsDue(
  actor: Actor,
  withinDays = 30,
  asOf: Date = new Date(),
): Promise<Result<readonly { affiliationId: string; probationEndDate: Date | null }[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYEE_READ);
  if (isErr(allowed)) return allowed;

  const to = new Date(asOf.getTime() + withinDays * 86_400_000);
  const rows = await findProbationsDue(asOf, to);
  return ok(rows.map((row) => ({ affiliationId: row.affiliationId, probationEndDate: row.probationEndDate })));
}

/** Employment status as of today, for the detail screen. */
export async function getEmploymentStatus(actor: Actor, affiliationId: string, asOf: Date = new Date()) {
  return resolveStatusAsOf(actor, affiliationId, asOf);
}

export { findProfileByAffiliation as findProfileForAffiliation };
