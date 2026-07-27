import { ERROR_CODES, err, isErr, ok, paginated, type Paginated, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import { PERMISSIONS, requirePermission, scopeFor, type Actor } from '@/modules/platform/access/api';
import type {
  AffiliationSearchInput,
  AffiliationView,
  AssignmentView,
  ChangeCategoryInput,
  ChangeEmploymentStatusInput,
  CloseAffiliationInput,
  CreateAffiliationInput,
  CreateAssignmentInput,
  EmploymentStatusView,
  ReportingChainView,
} from '@/modules/platform/affiliation/api/affiliation.types';
import {
  latestStatus,
  planAssignmentChange,
  planCategoryChange,
  resolveAssignmentOn,
  resolveStatusOn,
  validateAffiliation,
  validateAssignmentPeriods,
  validateStatusPeriod,
  validateStatusTransition,
  walkReportingChain,
  type AssignmentPeriod,
  type StatusPeriod,
} from '@/modules/platform/affiliation/domain/affiliation';
import {
  closeAssignment,
  findActiveAffiliationsForPeople,
  findAffiliationsHoldingDesignation,
  findPersonIdsInOrgUnits,
  countActiveAssignmentsByOrgUnit,
  closeStatusPeriod,
  findAffiliationById,
  findSupervisorsAsOf,
  insertAffiliation,
  insertAssignment,
  insertStatusPeriod,
  listAffiliations,
  listAffiliationsForPerson,
  listAssignments,
  listStatusHistory,
  updateAffiliation,
} from '@/modules/platform/affiliation/infrastructure/affiliation.repository';
import { diffFields, fieldsOnCreate, recordAudit, type AuditEntry } from '@/modules/platform/audit/api';
import { NUMBERING_SCHEMES, allocateNumber } from '@/modules/platform/masterdata/api';

const ENTITY_AFFILIATION = 'affiliation';
const ENTITY_ASSIGNMENT = 'affiliation_assignment';
const ENTITY_STATUS = 'employment_status_history';

type AffiliationRow = NonNullable<Awaited<ReturnType<typeof findAffiliationById>>>;
type AssignmentRow = Awaited<ReturnType<typeof listAssignments>>[number];
type StatusRow = Awaited<ReturnType<typeof listStatusHistory>>[number];

function toAffiliationView(row: AffiliationRow): AffiliationView {
  return {
    id: row.id,
    personId: row.personId,
    type: row.type,
    employeeNumber: row.employeeNumber,
    employmentCategory: row.employmentCategory,
    cadre: row.cadre,
    startDate: row.startDate,
    endDate: row.endDate,
    status: row.status,
    isPrimary: row.isPrimary,
    legalEntityId: row.legalEntityId,
  };
}

function toAssignmentView(row: AssignmentRow): AssignmentView {
  return {
    id: row.id,
    affiliationId: row.affiliationId,
    orgUnitId: row.orgUnitId,
    designationId: row.designationId,
    gradeId: row.gradeId,
    costCenterId: row.costCenterId,
    locationId: row.locationId,
    reportsToAffiliationId: row.reportsToAffiliationId,
    assignmentType: row.assignmentType,
    changeReason: row.changeReason,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
  };
}

function toStatusView(row: StatusRow): EmploymentStatusView {
  return {
    id: row.id,
    affiliationId: row.affiliationId,
    status: row.status,
    remarks: row.remarks,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
  };
}

const asAssignmentPeriods = (rows: readonly AssignmentRow[]): AssignmentPeriod[] =>
  rows.map((row) => ({
    id: row.id,
    affiliationId: row.affiliationId,
    assignmentType: row.assignmentType,
    orgUnitId: row.orgUnitId,
    designationId: row.designationId,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
  }));

const asStatusPeriods = (rows: readonly StatusRow[]): StatusPeriod[] =>
  rows.map((row) => ({
    id: row.id,
    affiliationId: row.affiliationId,
    status: row.status,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
  }));

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getAffiliation(actor: Actor, id: string): Promise<Result<AffiliationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_READ);
  if (isErr(allowed)) return allowed;

  const row = await findAffiliationById(id);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such affiliation.');
  return ok(toAffiliationView(row));
}

export async function getAffiliationsForPerson(
  actor: Actor,
  personId: string,
): Promise<Result<readonly AffiliationView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listAffiliationsForPerson(personId);
  return ok(rows.map(toAffiliationView));
}

/** Only affiliations that have not ended. A person may legitimately hold several. */
export async function getActiveAffiliationsForPerson(
  actor: Actor,
  personId: string,
  asOf: Date = new Date(),
): Promise<Result<readonly AffiliationView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listAffiliationsForPerson(personId);
  return ok(
    rows
      .filter((row) => row.status !== 'SEPARATED')
      .filter((row) => row.startDate.getTime() <= asOf.getTime())
      .filter((row) => row.endDate === null || row.endDate.getTime() >= asOf.getTime())
      .map(toAffiliationView),
  );
}

export async function searchAffiliations(
  actor: Actor,
  input: AffiliationSearchInput,
): Promise<Result<Paginated<AffiliationView>>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_READ);
  if (isErr(allowed)) return allowed;

  // Applied inside the query (Phase 3 rule). Filtering fetched rows would still
  // leak the total, and an employee list showing 51 people to somebody entitled
  // to see one is exactly the failure this guards.
  const inScope = await getPersonIdsInScope(actor);
  const { rows, total, page, pageSize } = await listAffiliations({
    ...input,
    ...(inScope === 'all' ? {} : { restrictToPersonIds: inScope }),
  });
  return ok(paginated(rows.map(toAffiliationView), { page, pageSize, total }));
}

export async function getAssignmentHistory(
  actor: Actor,
  affiliationId: string,
): Promise<Result<readonly AssignmentView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listAssignments(affiliationId);
  return ok(rows.map(toAssignmentView));
}

/**
 * Where an affiliation sat on a given date.
 *
 * A past date returns the historical department, not the current one. This is
 * the only correct way to answer "which department was she in last March?", and
 * every report that resolves history must come through here.
 */
export async function resolveAssignmentAsOf(
  actor: Actor,
  affiliationId: string,
  date: Date = new Date(),
  assignmentType: 'PRIMARY' | 'ADDITIONAL_CHARGE' | 'DEPUTATION' = 'PRIMARY',
): Promise<Result<AssignmentView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listAssignments(affiliationId);
  const resolved = resolveAssignmentOn(asAssignmentPeriods(rows), date, assignmentType);

  if (resolved === null) {
    return err(
      ERROR_CODES.NO_EFFECTIVE_RECORD,
      `No ${assignmentType.toLowerCase().replace(/_/g, ' ')} assignment was in effect on ${date.toISOString().slice(0, 10)}.`,
    );
  }

  const row = rows.find((candidate) => candidate.id === resolved.id);
  if (row === undefined) return err(ERROR_CODES.NO_EFFECTIVE_RECORD, 'The assignment could not be resolved.');
  return ok(toAssignmentView(row));
}

export async function getStatusHistory(
  actor: Actor,
  affiliationId: string,
): Promise<Result<readonly EmploymentStatusView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYMENT_STATUS_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listStatusHistory(affiliationId);
  return ok(rows.map(toStatusView));
}

/**
 * The employment status in effect on a date.
 *
 * Employment status drives leave eligibility, and this is the only way to read
 * it. Nothing may infer it from an affiliation's status column, which answers a
 * different question.
 */
export async function resolveStatusAsOf(
  actor: Actor,
  affiliationId: string,
  date: Date = new Date(),
): Promise<Result<EmploymentStatusView>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYMENT_STATUS_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listStatusHistory(affiliationId);
  const resolved = resolveStatusOn(asStatusPeriods(rows), date);

  if (resolved === null) {
    return err(
      ERROR_CODES.NO_EFFECTIVE_RECORD,
      `No employment status was in effect on ${date.toISOString().slice(0, 10)}.`,
    );
  }

  const row = rows.find((candidate) => candidate.id === resolved.id);
  if (row === undefined) return err(ERROR_CODES.NO_EFFECTIVE_RECORD, 'The employment status could not be resolved.');
  return ok(toStatusView(row));
}

/**
 * The chain of approvers above an affiliation, as of a date.
 *
 * Walks `reports_to_affiliation_id` on the primary assignment in effect. Each
 * hop is one query, which is acceptable for a chain that is at most a handful
 * of levels deep and lets every hop resolve at the correct historical date.
 */
export async function getReportingChain(
  actor: Actor,
  affiliationId: string,
  asOf: Date = new Date(),
): Promise<Result<ReportingChainView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_READ);
  if (isErr(allowed)) return allowed;

  const supervisors = new Map<string, string | null>();
  const details = new Map<string, { designationId: string | null; orgUnitId: string | null }>();

  const load = async (id: string): Promise<void> => {
    if (supervisors.has(id)) return;
    const rows = await listAssignments(id);
    const resolved = resolveAssignmentOn(asAssignmentPeriods(rows), asOf, 'PRIMARY');
    const row = resolved === null ? undefined : rows.find((candidate) => candidate.id === resolved.id);
    supervisors.set(id, row?.reportsToAffiliationId ?? null);
    details.set(id, { designationId: row?.designationId ?? null, orgUnitId: row?.orgUnitId ?? null });
  };

  await load(affiliationId);

  // Walk breadth-first, loading each level before the pure walker consults it.
  // The walker stays pure and the cycle detection lives with the rule, not here.
  let frontier = supervisors.get(affiliationId) ?? null;
  const visited = new Set<string>([affiliationId]);
  while (frontier !== null && !visited.has(frontier)) {
    visited.add(frontier);
    await load(frontier);
    frontier = supervisors.get(frontier) ?? null;
  }

  const walked = walkReportingChain(affiliationId, (id) => supervisors.get(id) ?? null);

  return ok({
    chain: walked.chain.map((id) => ({
      affiliationId: id,
      designationId: details.get(id)?.designationId ?? null,
      orgUnitId: details.get(id)?.orgUnitId ?? null,
    })),
    truncatedByCycle: walked.truncatedByCycle,
    truncatedByDepth: walked.truncatedByDepth,
  });
}

/**
 * Headcount per org unit, as of a date.
 *
 * Exists so platform/organisation can render the tree without reaching into
 * this module's tables (CLAUDE.md §2.3 rule 3). Units with nobody in them are
 * absent from the map rather than present with a zero — the caller defaults.
 */
export async function getHeadcountByOrgUnit(
  actor: Actor,
  orgUnitIds: readonly string[],
  asOf: Date = new Date(),
): Promise<Result<ReadonlyMap<string, number>>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_READ);
  if (isErr(allowed)) return allowed;

  return ok(await countActiveAssignmentsByOrgUnit(orgUnitIds, asOf));
}

/** Batch supervisor lookup, for screens showing a whole department at once. */
export async function getSupervisorsAsOf(
  actor: Actor,
  affiliationIds: readonly string[],
  asOf: Date = new Date(),
): Promise<Result<ReadonlyMap<string, string | null>>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await findSupervisorsAsOf(affiliationIds, asOf);
  const resolved = new Map<string, string | null>();
  for (const row of rows) {
    // Ordered by effectiveFrom desc, so the first row per affiliation wins.
    if (!resolved.has(row.affiliationId)) resolved.set(row.affiliationId, row.reportsToAffiliationId);
  }
  return ok(resolved);
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function createAffiliation(
  actor: Actor,
  input: CreateAffiliationInput,
): Promise<Result<AffiliationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_CREATE);
  if (isErr(allowed)) return allowed;

  const valid = validateAffiliation(input);
  if (isErr(valid)) return valid;

  return withTransaction(async (tx) => {
    const existing = await listAffiliationsForPerson(input.personId, tx);
    const live = existing.filter((row) => row.status !== 'SEPARATED');

    // Exactly one primary among live affiliations. The first affiliation a
    // person holds is primary by default; a later one must be asked for.
    const isPrimary = input.isPrimary ?? live.length === 0;
    if (isPrimary && live.some((row) => row.isPrimary)) {
      return err(
        ERROR_CODES.RULE_VIOLATION,
        'This person already holds a primary affiliation. Close it or add this one as non-primary.',
      );
    }
    if (!isPrimary && live.length === 0) {
      return err(ERROR_CODES.RULE_VIOLATION, 'A person’s first affiliation must be the primary one.');
    }

    const employeeNumber = await resolveEmployeeNumber(input.employeeNumber, input.type, tx);
    if (isErr(employeeNumber)) return employeeNumber;

    const row = await insertAffiliation(
      {
        personId: input.personId,
        type: input.type,
        employeeNumber: employeeNumber.data,
        employmentCategory: input.employmentCategory,
        cadre: input.cadre,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
        isPrimary,
        legalEntityId: input.legalEntityId ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    const entries: AuditEntry[] = [
      {
        entityType: ENTITY_AFFILIATION,
        entityId: row.id,
        action: 'CREATE' as const,
        changedFields: fieldsOnCreate(row),
      },
    ];

    // The opening employment status. Most joiners start on probation (ASM-16);
    // a migrated employee may open already confirmed.
    const initialStatus = input.initialStatus ?? 'PROBATION';
    const statusRow = await insertStatusPeriod(
      {
        affiliationId: row.id,
        status: initialStatus,
        effectiveFrom: input.startDate,
        remarks: 'Opening status recorded with the affiliation.',
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    entries.push({
      entityType: ENTITY_STATUS,
      entityId: statusRow.id,
      action: 'CREATE' as const,
      changedFields: fieldsOnCreate(statusRow),
    });

    if (input.initialAssignment !== undefined) {
      const assignmentRow = await insertAssignment(
        {
          affiliationId: row.id,
          orgUnitId: input.initialAssignment.orgUnitId ?? null,
          designationId: input.initialAssignment.designationId ?? null,
          gradeId: input.initialAssignment.gradeId ?? null,
          costCenterId: input.initialAssignment.costCenterId ?? null,
          locationId: input.initialAssignment.locationId ?? null,
          reportsToAffiliationId: input.initialAssignment.reportsToAffiliationId ?? null,
          assignmentType: input.initialAssignment.assignmentType,
          changeReason: 'JOINING',
          effectiveFrom: input.startDate,
          effectiveTo: input.endDate ?? null,
          createdBy: actor.userAccountId,
          updatedBy: actor.userAccountId,
        },
        tx,
      );
      entries.push({
        entityType: ENTITY_ASSIGNMENT,
        entityId: assignmentRow.id,
        action: 'CREATE' as const,
        changedFields: fieldsOnCreate(assignmentRow),
      });
    }

    await recordAudit(actor, entries, tx);
    return ok(toAffiliationView(row));
  });
}

async function resolveEmployeeNumber(
  supplied: string | null | undefined,
  type: string,
  tx: Tx,
): Promise<Result<string | null>> {
  if (supplied != null && supplied.trim().length > 0) return ok(supplied.trim());
  // A guest engagement is not an employment and carries no employee number.
  if (type === 'GUEST_ENGAGEMENT') return ok(null);
  return allocateNumber(NUMBERING_SCHEMES.EMPLOYEE_NUMBER, tx);
}

/**
 * Adds an assignment: a transfer, promotion, redesignation or additional charge.
 *
 * Never updates an existing row's org unit or designation (rule 2). The
 * outgoing assignment is closed on the day before the new one takes effect, so
 * a report run as of any past date still resolves the department that was true
 * then.
 */
export async function addAssignment(
  actor: Actor,
  input: CreateAssignmentInput,
): Promise<Result<AssignmentView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_CREATE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const affiliation = await findAffiliationById(input.affiliationId, tx);
    if (affiliation === null) return err(ERROR_CODES.NOT_FOUND, 'No such affiliation.');

    const existing = asAssignmentPeriods(await listAssignments(input.affiliationId, tx));

    // An additional charge or deputation runs *alongside* the primary
    // assignment, so it opens a new period without closing anything. A change
    // to the primary assignment closes the previous one.
    const closesPrevious = input.assignmentType === 'PRIMARY';
    let effectiveFrom = input.effectiveFrom;
    let closeId: string | null = null;
    let closeOn: Date | null = null;

    if (closesPrevious) {
      const plan = planAssignmentChange(existing, input.assignmentType, input.effectiveFrom);
      if (isErr(plan)) return plan;
      effectiveFrom = plan.data.effectiveFrom;
      closeId = plan.data.closeAssignmentId;
      closeOn = plan.data.closeOn;
    }

    const remaining = closeId === null ? existing : existing.filter((row) => row.id !== closeId);
    const validPeriod = validateAssignmentPeriods(
      remaining,
      {
        affiliationId: input.affiliationId,
        assignmentType: input.assignmentType,
        orgUnitId: input.orgUnitId ?? null,
        designationId: input.designationId ?? null,
        effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
      },
      affiliation,
    );
    if (isErr(validPeriod)) return validPeriod;

    const entries: AuditEntry[] = [];

    if (closeId !== null && closeOn !== null) {
      const closed = await closeAssignment(closeId, closeOn, actor.userAccountId, tx);
      entries.push({
        entityType: ENTITY_ASSIGNMENT,
        entityId: closed.id,
        action: 'UPDATE' as const,
        changedFields: { effectiveTo: { old: null, new: closeOn.toISOString() } },
      });
    }

    const row = await insertAssignment(
      {
        affiliationId: input.affiliationId,
        orgUnitId: input.orgUnitId ?? null,
        designationId: input.designationId ?? null,
        gradeId: input.gradeId ?? null,
        costCenterId: input.costCenterId ?? null,
        locationId: input.locationId ?? null,
        reportsToAffiliationId: input.reportsToAffiliationId ?? null,
        assignmentType: input.assignmentType,
        changeReason: input.changeReason,
        effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    entries.push({
      entityType: ENTITY_ASSIGNMENT,
      entityId: row.id,
      action: 'CREATE' as const,
      changedFields: fieldsOnCreate(row),
    });

    await recordAudit(actor, entries, tx);
    return ok(toAssignmentView(row));
  });
}

export async function changeEmploymentStatus(
  actor: Actor,
  input: ChangeEmploymentStatusInput,
): Promise<Result<EmploymentStatusView>> {
  const allowed = requirePermission(actor, PERMISSIONS.EMPLOYMENT_STATUS_CHANGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const affiliation = await findAffiliationById(input.affiliationId, tx);
    if (affiliation === null) return err(ERROR_CODES.NOT_FOUND, 'No such affiliation.');

    const history = asStatusPeriods(await listStatusHistory(input.affiliationId, tx));
    const current = latestStatus(history);

    const transition = validateStatusTransition(current?.status ?? null, input.status);
    if (isErr(transition)) return transition;

    const period = validateStatusPeriod(history, input.effectiveFrom, affiliation);
    if (isErr(period)) return period;

    const entries: AuditEntry[] = [];

    if (current !== null && current.effectiveTo === null) {
      const closeOn = new Date(input.effectiveFrom.getTime() - 86_400_000);
      const closed = await closeStatusPeriod(current.id, closeOn, actor.userAccountId, tx);
      entries.push({
        entityType: ENTITY_STATUS,
        entityId: closed.id,
        action: 'UPDATE' as const,
        changedFields: { effectiveTo: { old: null, new: closeOn.toISOString() } },
      });
    }

    const row = await insertStatusPeriod(
      {
        affiliationId: input.affiliationId,
        status: input.status,
        effectiveFrom: input.effectiveFrom,
        remarks: input.remarks ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    entries.push({
      entityType: ENTITY_STATUS,
      entityId: row.id,
      action: 'CREATE' as const,
      changedFields: fieldsOnCreate(row),
    });

    // The affiliation's own status mirrors the terminal employment states so
    // that list screens can filter without resolving history for every row.
    const mirrored =
      input.status === 'SEPARATED'
        ? 'SEPARATED'
        : input.status === 'NOTICE_PERIOD'
          ? 'ON_NOTICE'
          : input.status === 'SUSPENDED'
            ? 'SUSPENDED'
            : 'ACTIVE';

    if (mirrored !== affiliation.status) {
      const updated = await updateAffiliation(
        input.affiliationId,
        {
          status: mirrored,
          // Separation closes the affiliation and gives up the primary flag.
          ...(mirrored === 'SEPARATED'
            ? { endDate: affiliation.endDate ?? input.effectiveFrom, isPrimary: false }
            : {}),
          updatedBy: actor.userAccountId,
        },
        tx,
      );
      entries.push({
        entityType: ENTITY_AFFILIATION,
        entityId: updated.id,
        action: 'UPDATE' as const,
        changedFields: diffFields(affiliation, updated),
      });
    }

    await recordAudit(actor, entries, tx);
    return ok(toStatusView(row));
  });
}

export async function closeAffiliation(
  actor: Actor,
  input: CloseAffiliationInput,
): Promise<Result<AffiliationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_CLOSE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const before = await findAffiliationById(input.affiliationId, tx);
    if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such affiliation.');
    if (before.status === 'SEPARATED') {
      return err(ERROR_CODES.INVALID_STATE_TRANSITION, 'That affiliation is already closed.');
    }
    if (input.endDate.getTime() < before.startDate.getTime()) {
      return err(ERROR_CODES.PERIOD_INVALID, 'An affiliation cannot end before it began.', [
        { field: 'endDate', message: `the affiliation began ${before.startDate.toISOString().slice(0, 10)}` },
      ]);
    }

    const after = await updateAffiliation(
      input.affiliationId,
      { endDate: input.endDate, status: 'SEPARATED', isPrimary: false, updatedBy: actor.userAccountId },
      tx,
    );

    const entries: AuditEntry[] = [
      {
        entityType: ENTITY_AFFILIATION,
        entityId: after.id,
        action: 'UPDATE' as const,
        changedFields: diffFields(before, after),
      },
    ];

    // Close any open assignment and status period on the same day, so nothing
    // is left recorded as in effect after the person has gone.
    for (const assignment of await listAssignments(input.affiliationId, tx)) {
      if (assignment.effectiveTo === null) {
        await closeAssignment(assignment.id, input.endDate, actor.userAccountId, tx);
        entries.push({
          entityType: ENTITY_ASSIGNMENT,
          entityId: assignment.id,
          action: 'UPDATE' as const,
          changedFields: { effectiveTo: { old: null, new: input.endDate.toISOString() } },
        });
      }
    }

    const history = await listStatusHistory(input.affiliationId, tx);
    const open = history.find((row) => row.effectiveTo === null);
    if (open !== undefined && open.status !== 'SEPARATED') {
      await closeStatusPeriod(open.id, input.endDate, actor.userAccountId, tx);
      const separated = await insertStatusPeriod(
        {
          affiliationId: input.affiliationId,
          status: 'SEPARATED',
          effectiveFrom: input.endDate,
          remarks: input.reason ?? null,
          createdBy: actor.userAccountId,
          updatedBy: actor.userAccountId,
        },
        tx,
      );
      entries.push({
        entityType: ENTITY_STATUS,
        entityId: separated.id,
        action: 'CREATE' as const,
        changedFields: fieldsOnCreate(separated),
      });
    }

    await recordAudit(actor, entries, tx);
    return ok(toAffiliationView(after));
  });
}

/**
 * Converts an affiliation from one employment category to another.
 *
 * Contract to regular is the case the PRD names. The outgoing affiliation is
 * closed the day before, and a new one opens on the *same person* — one person
 * record, two category periods. Creating a second person here would be the
 * single worst thing this system could do, because every historical leave
 * balance, approval and document would belong to a stranger.
 */
export async function changeEmploymentCategory(
  actor: Actor,
  input: ChangeCategoryInput,
): Promise<Result<AffiliationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_UPDATE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const current = await findAffiliationById(input.affiliationId, tx);
    if (current === null) return err(ERROR_CODES.NOT_FOUND, 'No such affiliation.');

    const plan = planCategoryChange(current, input.newCategory, input.effectiveFrom);
    if (isErr(plan)) return plan;

    const newType = input.newType ?? current.type;
    const newCadre = input.newCadre ?? current.cadre;

    const valid = validateAffiliation({
      startDate: plan.data.newStartDate,
      endDate: null,
      type: newType,
      employmentCategory: input.newCategory,
      cadre: newCadre,
    });
    if (isErr(valid)) return valid;

    const entries: AuditEntry[] = [];

    // 1. Close the outgoing affiliation.
    const closed = await updateAffiliation(
      plan.data.closeAffiliationId,
      {
        endDate: plan.data.closeOn,
        status: 'SEPARATED',
        isPrimary: false,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    entries.push({
      entityType: ENTITY_AFFILIATION,
      entityId: closed.id,
      action: 'UPDATE' as const,
      changedFields: diffFields(current, closed),
    });

    for (const assignment of await listAssignments(current.id, tx)) {
      if (assignment.effectiveTo === null) {
        await closeAssignment(assignment.id, plan.data.closeOn, actor.userAccountId, tx);
        entries.push({
          entityType: ENTITY_ASSIGNMENT,
          entityId: assignment.id,
          action: 'UPDATE' as const,
          changedFields: { effectiveTo: { old: null, new: plan.data.closeOn.toISOString() } },
        });
      }
    }

    const priorHistory = await listStatusHistory(current.id, tx);
    const openStatus = priorHistory.find((row) => row.effectiveTo === null);
    if (openStatus !== undefined) {
      await closeStatusPeriod(openStatus.id, plan.data.closeOn, actor.userAccountId, tx);
      entries.push({
        entityType: ENTITY_STATUS,
        entityId: openStatus.id,
        action: 'UPDATE' as const,
        changedFields: { effectiveTo: { old: null, new: plan.data.closeOn.toISOString() } },
      });
    }

    // 2. Open the new one on the same person.
    const employeeNumber = await resolveEmployeeNumber(input.employeeNumber, newType, tx);
    if (isErr(employeeNumber)) return employeeNumber;

    const opened = await insertAffiliation(
      {
        personId: current.personId,
        type: newType,
        employeeNumber: employeeNumber.data,
        employmentCategory: input.newCategory,
        cadre: newCadre,
        startDate: plan.data.newStartDate,
        endDate: null,
        isPrimary: true,
        legalEntityId: current.legalEntityId,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    entries.push({
      entityType: ENTITY_AFFILIATION,
      entityId: opened.id,
      action: 'CREATE' as const,
      changedFields: fieldsOnCreate(opened),
    });

    const initialStatus = input.initialStatus ?? 'PROBATION';
    const statusRow = await insertStatusPeriod(
      {
        affiliationId: opened.id,
        status: initialStatus,
        effectiveFrom: plan.data.newStartDate,
        remarks: `Category changed from ${current.employmentCategory} to ${input.newCategory}.`,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    entries.push({
      entityType: ENTITY_STATUS,
      entityId: statusRow.id,
      action: 'CREATE' as const,
      changedFields: fieldsOnCreate(statusRow),
    });

    // 3. Carry the assignment forward, so the person does not appear to leave
    //    their department on the day their category changed.
    const lastAssignment = (await listAssignments(current.id, tx)).find(
      (row) => row.assignmentType === 'PRIMARY',
    );
    if (lastAssignment !== undefined) {
      const carried = await insertAssignment(
        {
          affiliationId: opened.id,
          orgUnitId: lastAssignment.orgUnitId,
          designationId: lastAssignment.designationId,
          gradeId: lastAssignment.gradeId,
          costCenterId: lastAssignment.costCenterId,
          locationId: lastAssignment.locationId,
          reportsToAffiliationId: lastAssignment.reportsToAffiliationId,
          assignmentType: 'PRIMARY',
          changeReason: 'JOINING',
          effectiveFrom: plan.data.newStartDate,
          createdBy: actor.userAccountId,
          updatedBy: actor.userAccountId,
        },
        tx,
      );
      entries.push({
        entityType: ENTITY_ASSIGNMENT,
        entityId: carried.id,
        action: 'CREATE' as const,
        changedFields: fieldsOnCreate(carried),
      });
    }

    await recordAudit(actor, entries, tx);
    return ok(toAffiliationView(opened));
  });
}

/**
 * Which people the actor may see, given their org scope.
 *
 * Org units live on assignments, which this module owns, so the question is
 * answered here and platform/identity applies the answer inside its query
 * (Phase 3 rule: scope in the query, never as a filter over fetched rows).
 *
 * `'all'` is deliberately distinct from a list, so a caller cannot mistake
 * "unrestricted" for "restricted to nothing" — the difference between the whole
 * university and an empty screen.
 */
export async function getPersonIdsInScope(
  actor: Actor,
  asOf: Date = new Date(),
): Promise<'all' | readonly string[]> {
  const scope = scopeFor(actor, PERMISSIONS.PERSON_READ);

  switch (scope.kind) {
    case 'all':
      return 'all';
    case 'none':
      return [];
    case 'self':
      return actor.personId === null ? [] : [actor.personId];
    case 'legalEntities': {
      // No org-unit narrowing, so entity scope is as wide as this module can
      // usefully answer; identity applies nothing further.
      return 'all';
    }
    case 'orgUnits': {
      const inUnits = await findPersonIdsInOrgUnits(scope.unitIds, asOf);
      // Someone always sees their own record, even from outside their scope.
      return actor.personId === null ? inUnits : [...new Set([...inUnits, actor.personId])];
    }
  }
}

/**
 * Active affiliations holding a designation on a date, with their org unit.
 *
 * The approval router needs this to find whoever holds the approving-authority
 * designation, and needs their unit to pick the *nearest* one — a university
 * has several Deans, and a request must reach the applicant's.
 */
export async function getAffiliationsHoldingDesignation(
  actor: Actor,
  designationId: string,
  asOf: Date = new Date(),
): Promise<Result<readonly { affiliationId: string; orgUnitId: string | null }[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ASSIGNMENT_READ);
  if (isErr(allowed)) return allowed;
  return ok(await findAffiliationsHoldingDesignation(designationId, asOf));
}

/** Active affiliations belonging to any of these people. */
export async function getActiveAffiliationIdsForPeople(
  actor: Actor,
  personIds: readonly string[],
): Promise<Result<readonly string[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.AFFILIATION_READ);
  if (isErr(allowed)) return allowed;
  return ok(await findActiveAffiliationsForPeople(personIds));
}
