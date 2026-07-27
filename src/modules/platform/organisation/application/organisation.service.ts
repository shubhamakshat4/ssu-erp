import { closePeriodBefore, resolveAsOf, toCalendarDay } from '@/lib/effective-dating';
import { ERROR_CODES, err, isErr, ok, type Result } from '@/lib/result';
import { withTransaction, type Tx } from '@/lib/unit-of-work';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import { getHeadcountByOrgUnit, searchAffiliations } from '@/modules/platform/affiliation/api';
import { diffFields, fieldsOnCreate, recordAudit, type AuditEntry } from '@/modules/platform/audit/api';
import type {
  Choice,
  CostCenterView,
  CreateCostCenterInput,
  CreateDesignationInput,
  CreateGradeInput,
  CreateLocationInput,
  CreateOrgUnitInput,
  DesignationView,
  GradeView,
  LegalEntityView,
  LocationView,
  OrgTreeNode,
  OrgUnitAsOfView,
  OrgUnitHistoryView,
  OrgUnitView,
  RenameOrgUnitInput,
  ReparentOrgUnitInput,
  SetOrgUnitStatusInput,
  SetUnitHeadInput,
  UpdateDesignationInput,
} from '@/modules/platform/organisation/api/organisation.types';
import {
  authorityChainOf,
  buildTree,
  validateApprovingAuthority,
  validateCode,
  validateCoordinates,
  validateDeactivation,
  validateHistoryChange,
  validateOrgUnit,
  validateReparent,
  type TreeNode,
  type UnitNode,
} from '@/modules/platform/organisation/domain/organisation';
import {
  closeOrgUnitHistory,
  countActiveChildren,
  findDesignation,
  findLegalEntity,
  findOrgUnit,
  findOrgUnitByCode,
  insertCostCenter,
  insertDesignation,
  insertGrade,
  insertLocation,
  insertOrgUnit,
  insertOrgUnitHistory,
  listCostCenters,
  listDesignations,
  listGrades,
  listLegalEntities,
  listLocations,
  listOrgUnitHistory,
  listOrgUnitHistoryAsOf,
  listOrgUnits,
  selectAncestorIds,
  selectDescendantIds,
  updateDesignation as updateDesignationRow,
  updateOrgUnit,
} from '@/modules/platform/organisation/infrastructure/organisation.repository';

const ENTITY_ORG_UNIT = 'org_unit';
const ENTITY_ORG_UNIT_HISTORY = 'org_unit_history';
const ENTITY_DESIGNATION = 'designation';
const ENTITY_GRADE = 'grade';
const ENTITY_COST_CENTER = 'cost_center';
const ENTITY_LOCATION = 'location';

type OrgUnitRow = NonNullable<Awaited<ReturnType<typeof findOrgUnit>>>;
type HistoryRow = Awaited<ReturnType<typeof listOrgUnitHistory>>[number];
type DesignationRow = Awaited<ReturnType<typeof listDesignations>>[number];

function toUnitView(row: OrgUnitRow): OrgUnitView {
  return {
    id: row.id,
    legalEntityId: row.legalEntityId,
    parentId: row.parentId,
    code: row.code,
    name: row.name,
    shortName: row.shortName,
    type: row.type,
    costCenterId: row.costCenterId,
    status: row.status,
  };
}

function toHistoryView(row: HistoryRow): OrgUnitHistoryView {
  return {
    id: row.id,
    orgUnitId: row.orgUnitId,
    name: row.name,
    parentId: row.parentId,
    headAffiliationId: row.headAffiliationId,
    changeReason: row.changeReason,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
  };
}

function toDesignationView(row: DesignationRow): DesignationView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    cadre: row.cadre,
    isAcademic: row.isAcademic,
    gradeId: row.gradeId,
    approvingAuthorityDesignationId: row.approvingAuthorityDesignationId,
    sortOrder: row.sortOrder,
    status: row.status,
  };
}

/**
 * Overlays a unit's current row with what was true on `asOf`.
 *
 * The name and parent come from history, not from `org_unit` — that is the
 * whole point of the history table, and it is why a report run as of last year
 * shows the department's old name after a rename.
 */
function overlayAsOf(row: OrgUnitRow, history: HistoryRow | null, asOf: Date): OrgUnitAsOfView {
  return {
    ...toUnitView(row),
    name: history?.name ?? row.name,
    parentId: history === null ? row.parentId : history.parentId,
    headAffiliationId: history?.headAffiliationId ?? null,
    asOf,
    effectiveFrom: history?.effectiveFrom ?? row.createdAt,
    effectiveTo: history?.effectiveTo ?? null,
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getLegalEntities(actor: Actor): Promise<Result<readonly LegalEntityView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.LEGAL_ENTITY_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listLegalEntities();
  return ok(
    rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      registeredName: row.registeredName,
      address: row.address,
      pan: row.pan,
      tan: row.tan,
      gstin: row.gstin,
      pfEstablishmentCode: row.pfEstablishmentCode,
      esiCode: row.esiCode,
      status: row.status,
    })),
  );
}

export async function getOrgUnit(actor: Actor, id: string): Promise<Result<OrgUnitView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const row = await findOrgUnit(id);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such organisation unit.');
  return ok(toUnitView(row));
}

/**
 * A unit as it was on a date.
 *
 * Resolves name, parent and head from history. A date before the unit existed
 * returns NO_EFFECTIVE_RECORD rather than silently falling back to today's
 * values, because a report that quietly substitutes current data for missing
 * history is worse than one that says it cannot answer.
 */
export async function getOrgUnitAsOf(
  actor: Actor,
  id: string,
  date: Date = new Date(),
): Promise<Result<OrgUnitAsOfView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const row = await findOrgUnit(id);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such organisation unit.');

  const history = await listOrgUnitHistory(id);
  const resolved = resolveAsOf(history, date);

  if (resolved === null) {
    return err(
      ERROR_CODES.NO_EFFECTIVE_RECORD,
      `${row.name} did not exist on ${toCalendarDay(date).toISOString().slice(0, 10)}.`,
    );
  }

  return ok(overlayAsOf(row, resolved, date));
}

export async function getOrgUnitHistory(
  actor: Actor,
  id: string,
): Promise<Result<readonly OrgUnitHistoryView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listOrgUnitHistory(id);
  return ok(rows.map(toHistoryView));
}

/**
 * The whole tree as of a date, with headcount per node.
 *
 * Headcount comes from the affiliation module's service, never from a join —
 * organisation does not know how to read another module's tables (CLAUDE.md
 * §2.3 rule 3). One call, grouped in memory, rather than one call per node.
 */
export async function getOrgTree(
  actor: Actor,
  options: { asOf?: Date; legalEntityId?: string; includeInactive?: boolean } = {},
): Promise<Result<readonly OrgTreeNode[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const asOf = options.asOf ?? new Date();
  const rows = await listOrgUnits({
    ...(options.legalEntityId !== undefined ? { legalEntityId: options.legalEntityId } : {}),
    ...(options.includeInactive !== undefined ? { includeInactive: options.includeInactive } : {}),
  });

  const history = await listOrgUnitHistoryAsOf(
    rows.map((row) => row.id),
    asOf,
  );
  const historyByUnit = new Map<string, HistoryRow>();
  for (const entry of history) {
    if (!historyByUnit.has(entry.orgUnitId)) historyByUnit.set(entry.orgUnitId, entry);
  }

  // Units that did not exist on `asOf` are dropped, so the tree is genuinely
  // the tree as it stood that day rather than today's tree with old names.
  const resolved = rows
    .filter((row) => historyByUnit.has(row.id))
    .map((row) => overlayAsOf(row, historyByUnit.get(row.id) ?? null, asOf));

  const headcount = await getHeadcountByOrgUnit(
    actor,
    resolved.map((unit) => unit.id),
    asOf,
  );
  if (isErr(headcount)) return headcount;

  const tree = buildTree<OrgUnitAsOfView & UnitNode>(resolved, (a, b) => a.name.localeCompare(b.name));

  const decorate = (node: TreeNode<OrgUnitAsOfView & UnitNode>): OrgTreeNode => {
    const children = node.children.map(decorate);
    const own = headcount.data.get(node.unit.id) ?? 0;
    return {
      unit: node.unit,
      depth: node.depth,
      headcount: own,
      rollupHeadcount: own + children.reduce((sum, child) => sum + child.rollupHeadcount, 0),
      children,
    };
  };

  return ok(tree.map(decorate));
}

/** Every unit at or below `id`, including itself. For org-scoped visibility. */
export async function getDescendantUnitIds(actor: Actor, id: string): Promise<Result<readonly string[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;
  return ok(await selectDescendantIds(id));
}

/** Every unit above `id`, nearest first. For approval escalation. */
export async function getAncestorUnitIds(actor: Actor, id: string): Promise<Result<readonly string[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;
  return ok(await selectAncestorIds(id));
}

/** Who ran the unit on a date. Null where no head has been recorded. */
export async function getUnitHead(
  actor: Actor,
  orgUnitId: string,
  asOf: Date = new Date(),
): Promise<Result<string | null>> {
  const resolved = await getOrgUnitAsOf(actor, orgUnitId, asOf);
  if (isErr(resolved)) return resolved;
  return ok(resolved.data.headAffiliationId);
}

export async function getDesignations(
  actor: Actor,
  includeInactive = false,
): Promise<Result<readonly DesignationView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.DESIGNATION_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listDesignations(includeInactive);
  return ok(rows.map(toDesignationView));
}

export async function getDesignation(actor: Actor, id: string): Promise<Result<DesignationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.DESIGNATION_READ);
  if (isErr(allowed)) return allowed;

  const row = await findDesignation(id);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such designation.');
  return ok(toDesignationView(row));
}

/**
 * The designation that approves for this one, per Leave Policy §3.3.
 *
 * Returns null where no explicit mapping exists. That is not an error — it is
 * the ASM-13 case, and the approval engine falls back to the head of the
 * applicant's org unit, then the parent unit's head.
 */
export async function getApprovingAuthorityDesignation(
  actor: Actor,
  designationId: string,
): Promise<Result<DesignationView | null>> {
  const allowed = requirePermission(actor, PERMISSIONS.DESIGNATION_READ);
  if (isErr(allowed)) return allowed;

  const row = await findDesignation(designationId);
  if (row === null) return err(ERROR_CODES.NOT_FOUND, 'No such designation.');
  if (row.approvingAuthorityDesignationId === null) return ok(null);

  const authority = await findDesignation(row.approvingAuthorityDesignationId);
  return ok(authority === null ? null : toDesignationView(authority));
}

/** The full chain of approving authorities above a designation, nearest first. */
export async function getApprovingAuthorityChain(
  actor: Actor,
  designationId: string,
): Promise<Result<readonly DesignationView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.DESIGNATION_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listDesignations(true);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const chain = authorityChainOf(rows, designationId);
  return ok(chain.map((id) => byId.get(id)).filter((row): row is DesignationRow => row !== undefined).map(toDesignationView));
}

export async function getGrades(actor: Actor, includeInactive = false): Promise<Result<readonly GradeView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listGrades(includeInactive);
  return ok(
    rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      level: row.level,
      payScaleReference: row.payScaleReference,
      status: row.status,
    })),
  );
}

export async function getCostCenters(actor: Actor): Promise<Result<readonly CostCenterView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listCostCenters();
  return ok(
    rows.map((row) => ({
      id: row.id,
      legalEntityId: row.legalEntityId,
      code: row.code,
      name: row.name,
      status: row.status,
    })),
  );
}

export async function getLocations(actor: Actor): Promise<Result<readonly LocationView[]>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const rows = await listLocations();
  return ok(
    rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      type: row.type,
      parentId: row.parentId,
      address: row.address,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      geofenceRadiusM: row.geofenceRadiusM,
      status: row.status,
    })),
  );
}

/**
 * Every picker option a form needs, in one call.
 *
 * Phase 1's assignment forms took raw UUIDs because the organisation master did
 * not exist. This is what replaces them.
 */
export interface OrganisationChoices {
  readonly legalEntities: readonly Choice[];
  readonly orgUnits: readonly Choice[];
  readonly designations: readonly Choice[];
  readonly grades: readonly Choice[];
  readonly costCenters: readonly Choice[];
  readonly locations: readonly Choice[];
}

export async function getOrganisationChoices(actor: Actor): Promise<Result<OrganisationChoices>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_READ);
  if (isErr(allowed)) return allowed;

  const [entities, units, designations, grades, costCenters, locations] = await Promise.all([
    listLegalEntities(),
    listOrgUnits(),
    listDesignations(),
    listGrades(),
    listCostCenters(),
    listLocations(),
  ]);

  // Units are indented by depth so a flat <select> still reads as a hierarchy.
  const tree = buildTree<UnitNode & { id: string; name: string; parentId: string | null }>(
    units.map((row) => ({ id: row.id, name: row.name, parentId: row.parentId })),
    (a, b) => a.name.localeCompare(b.name),
  );
  const flat: Choice[] = [];
  const walk = (nodes: readonly TreeNode<{ id: string; name: string; parentId: string | null }>[]): void => {
    for (const node of nodes) {
      flat.push({ id: node.unit.id, label: `${'— '.repeat(node.depth)}${node.unit.name}` });
      walk(node.children);
    }
  };
  walk(tree);

  return ok({
    legalEntities: entities.map((row) => ({ id: row.id, label: row.name })),
    orgUnits: flat,
    designations: designations.map((row) => ({
      id: row.id,
      label: row.name,
      group: row.cadre === 'TEACHING' ? 'Teaching' : 'Non-teaching',
    })),
    grades: grades.map((row) => ({ id: row.id, label: `${row.name} (level ${row.level})` })),
    costCenters: costCenters.map((row) => ({ id: row.id, label: `${row.code} — ${row.name}` })),
    locations: locations.map((row) => ({ id: row.id, label: row.name, group: row.type })),
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export async function createOrgUnit(actor: Actor, input: CreateOrgUnitInput): Promise<Result<OrgUnitView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_MANAGE);
  if (isErr(allowed)) return allowed;

  const valid = validateOrgUnit(input);
  if (isErr(valid)) return valid;

  const code = validateCode(input.code);
  if (isErr(code)) return code;

  return withTransaction(async (tx) => {
    const entity = await findLegalEntity(input.legalEntityId, tx);
    if (entity === null) return err(ERROR_CODES.NOT_FOUND, 'No such legal entity.');

    const duplicate = await findOrgUnitByCode(input.legalEntityId, code.data, tx);
    if (duplicate !== null) {
      return err(ERROR_CODES.ALREADY_EXISTS, `A unit with code ${code.data} already exists.`);
    }

    if (input.parentId != null) {
      const parent = await findOrgUnit(input.parentId, tx);
      if (parent === null) return err(ERROR_CODES.NOT_FOUND, 'The chosen parent unit does not exist.');
    }

    const effectiveFrom = toCalendarDay(input.effectiveFrom ?? new Date());

    const row = await insertOrgUnit(
      {
        legalEntityId: input.legalEntityId,
        parentId: input.parentId ?? null,
        code: code.data,
        name: input.name.trim(),
        shortName: input.shortName ?? null,
        type: input.type,
        costCenterId: input.costCenterId ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    // The opening history row. Every later rename, reparent or head change
    // closes this and opens another.
    const history = await insertOrgUnitHistory(
      {
        orgUnitId: row.id,
        name: row.name,
        parentId: row.parentId,
        headAffiliationId: input.headAffiliationId ?? null,
        changeReason: 'CREATION',
        effectiveFrom,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    await recordAudit(
      actor,
      [
        { entityType: ENTITY_ORG_UNIT, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) },
        {
          entityType: ENTITY_ORG_UNIT_HISTORY,
          entityId: history.id,
          action: 'CREATE',
          changedFields: fieldsOnCreate(history),
        },
      ],
      tx,
    );

    return ok(toUnitView(row));
  });
}

/**
 * Records a change to a unit's effective-dated attributes.
 *
 * Shared by rename, reparent and head change because all three are the same
 * operation: close the open period the day before, open a new one carrying the
 * changed value forward alongside the unchanged ones. Doing it any other way
 * loses whichever attribute the caller did not happen to mention.
 */
async function recordUnitChange(
  actor: Actor,
  orgUnitId: string,
  effectiveFrom: Date,
  changeReason: 'RENAME' | 'REPARENT' | 'HEAD_CHANGE' | 'REORGANISATION',
  changes: { name?: string; parentId?: string | null; headAffiliationId?: string | null },
  tx: Tx,
): Promise<Result<{ entries: AuditEntry[]; historyId: string }>> {
  const history = await listOrgUnitHistory(orgUnitId, tx);
  const open = history.find((row) => row.effectiveTo === null);

  if (open === undefined) {
    return err(ERROR_CODES.NO_EFFECTIVE_RECORD, 'This unit has no open history period to supersede.');
  }

  const valid = validateHistoryChange(open.effectiveFrom, effectiveFrom);
  if (isErr(valid)) return valid;

  const from = toCalendarDay(effectiveFrom);
  const closeOn = closePeriodBefore(from).effectiveTo;

  const closed = await closeOrgUnitHistory(open.id, closeOn, actor.userAccountId, tx);

  const opened = await insertOrgUnitHistory(
    {
      orgUnitId,
      name: changes.name ?? open.name,
      parentId: changes.parentId === undefined ? open.parentId : changes.parentId,
      headAffiliationId:
        changes.headAffiliationId === undefined ? open.headAffiliationId : changes.headAffiliationId,
      changeReason,
      effectiveFrom: from,
      createdBy: actor.userAccountId,
      updatedBy: actor.userAccountId,
    },
    tx,
  );

  return ok({
    historyId: opened.id,
    entries: [
      {
        entityType: ENTITY_ORG_UNIT_HISTORY,
        entityId: closed.id,
        action: 'UPDATE',
        changedFields: { effectiveTo: { old: null, new: closeOn.toISOString() } },
      },
      {
        entityType: ENTITY_ORG_UNIT_HISTORY,
        entityId: opened.id,
        action: 'CREATE',
        changedFields: fieldsOnCreate(opened),
      },
    ],
  });
}

export async function renameOrgUnit(actor: Actor, input: RenameOrgUnitInput): Promise<Result<OrgUnitView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_MANAGE);
  if (isErr(allowed)) return allowed;

  if (input.name.trim().length === 0) {
    return err(ERROR_CODES.VALIDATION_FAILED, 'A name is required.', [{ field: 'name', message: 'is required' }]);
  }

  return withTransaction(async (tx) => {
    const before = await findOrgUnit(input.orgUnitId, tx);
    if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such organisation unit.');

    const change = await recordUnitChange(
      actor,
      input.orgUnitId,
      input.effectiveFrom,
      'RENAME',
      { name: input.name.trim() },
      tx,
    );
    if (isErr(change)) return change;

    const after = await updateOrgUnit(
      input.orgUnitId,
      { name: input.name.trim(), shortName: input.shortName ?? before.shortName, updatedBy: actor.userAccountId },
      tx,
    );

    await recordAudit(
      actor,
      [
        ...change.data.entries,
        {
          entityType: ENTITY_ORG_UNIT,
          entityId: after.id,
          action: 'UPDATE',
          changedFields: diffFields(before, after),
        },
      ],
      tx,
    );

    return ok(toUnitView(after));
  });
}

export async function reparentOrgUnit(actor: Actor, input: ReparentOrgUnitInput): Promise<Result<OrgUnitView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const before = await findOrgUnit(input.orgUnitId, tx);
    if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such organisation unit.');

    // Cycle check against every unit, including inactive ones: an inactive unit
    // is still a node in the tree and can still close a loop.
    const units = await listOrgUnits({ includeInactive: true }, tx);
    const cycleFree = validateReparent(
      units.map((row) => ({ id: row.id, parentId: row.parentId })),
      input.orgUnitId,
      input.newParentId,
    );
    if (isErr(cycleFree)) return cycleFree;

    const change = await recordUnitChange(
      actor,
      input.orgUnitId,
      input.effectiveFrom,
      'REPARENT',
      { parentId: input.newParentId },
      tx,
    );
    if (isErr(change)) return change;

    const after = await updateOrgUnit(
      input.orgUnitId,
      { parentId: input.newParentId, updatedBy: actor.userAccountId },
      tx,
    );

    await recordAudit(
      actor,
      [
        ...change.data.entries,
        {
          entityType: ENTITY_ORG_UNIT,
          entityId: after.id,
          action: 'UPDATE',
          changedFields: diffFields(before, after),
        },
      ],
      tx,
    );

    return ok(toUnitView(after));
  });
}

export async function setUnitHead(actor: Actor, input: SetUnitHeadInput): Promise<Result<OrgUnitView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const unit = await findOrgUnit(input.orgUnitId, tx);
    if (unit === null) return err(ERROR_CODES.NOT_FOUND, 'No such organisation unit.');

    const change = await recordUnitChange(
      actor,
      input.orgUnitId,
      input.effectiveFrom,
      'HEAD_CHANGE',
      { headAffiliationId: input.headAffiliationId },
      tx,
    );
    if (isErr(change)) return change;

    await recordAudit(actor, change.data.entries, tx);
    return ok(toUnitView(unit));
  });
}

/**
 * Activates or deactivates a unit.
 *
 * Deactivation is blocked while people are still assigned or sub-units are
 * still active. The block returns the counts, because "you cannot do that" is
 * useless without "here is what to fix first".
 */
export async function setOrgUnitStatus(
  actor: Actor,
  input: SetOrgUnitStatusInput,
): Promise<Result<OrgUnitView>> {
  const allowed = requirePermission(actor, PERMISSIONS.ORG_UNIT_MANAGE);
  if (isErr(allowed)) return allowed;

  const before = await findOrgUnit(input.orgUnitId);
  if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such organisation unit.');

  if (input.status === 'INACTIVE') {
    const [activeChildCount, assigned] = await Promise.all([
      countActiveChildren(input.orgUnitId),
      searchAffiliations(actor, { orgUnitId: input.orgUnitId, status: 'ACTIVE', pageSize: 1 }),
    ]);
    if (isErr(assigned)) return assigned;

    const permitted = validateDeactivation(before.name, {
      activeChildCount,
      activeAssignmentCount: assigned.data.meta.total,
    });
    if (isErr(permitted)) return permitted;
  }

  return withTransaction(async (tx) => {
    const after = await updateOrgUnit(input.orgUnitId, { status: input.status, updatedBy: actor.userAccountId }, tx);
    await recordAudit(
      actor,
      [
        {
          entityType: ENTITY_ORG_UNIT,
          entityId: after.id,
          action: 'UPDATE',
          changedFields: diffFields(before, after),
        },
      ],
      tx,
    );
    return ok(toUnitView(after));
  });
}

export async function createDesignation(
  actor: Actor,
  input: CreateDesignationInput,
): Promise<Result<DesignationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.DESIGNATION_MANAGE);
  if (isErr(allowed)) return allowed;

  const code = validateCode(input.code);
  if (isErr(code)) return code;

  return withTransaction(async (tx) => {
    const existing = await listDesignations(true, tx);
    if (existing.some((row) => row.code === code.data)) {
      return err(ERROR_CODES.ALREADY_EXISTS, `A designation with code ${code.data} already exists.`);
    }

    const row = await insertDesignation(
      {
        code: code.data,
        name: input.name.trim(),
        cadre: input.cadre,
        isAcademic: input.isAcademic ?? false,
        gradeId: input.gradeId ?? null,
        approvingAuthorityDesignationId: input.approvingAuthorityDesignationId ?? null,
        sortOrder: input.sortOrder ?? 0,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    // Validated after insert so the new row is part of the graph being checked.
    const authorityValid = validateApprovingAuthority(
      [...existing, row],
      row.id,
      row.approvingAuthorityDesignationId,
    );
    if (isErr(authorityValid)) return authorityValid;

    await recordAudit(
      actor,
      [{ entityType: ENTITY_DESIGNATION, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );

    return ok(toDesignationView(row));
  });
}

export async function updateDesignation(
  actor: Actor,
  input: UpdateDesignationInput,
): Promise<Result<DesignationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.DESIGNATION_MANAGE);
  if (isErr(allowed)) return allowed;

  return withTransaction(async (tx) => {
    const before = await findDesignation(input.designationId, tx);
    if (before === null) return err(ERROR_CODES.NOT_FOUND, 'No such designation.');

    if (input.approvingAuthorityDesignationId !== undefined) {
      const all = await listDesignations(true, tx);
      const authorityValid = validateApprovingAuthority(
        all,
        input.designationId,
        input.approvingAuthorityDesignationId,
      );
      if (isErr(authorityValid)) return authorityValid;
    }

    const after = await updateDesignationRow(
      input.designationId,
      {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.cadre !== undefined ? { cadre: input.cadre } : {}),
        ...(input.isAcademic !== undefined ? { isAcademic: input.isAcademic } : {}),
        ...(input.gradeId !== undefined ? { gradeId: input.gradeId } : {}),
        ...(input.approvingAuthorityDesignationId !== undefined
          ? { approvingAuthorityDesignationId: input.approvingAuthorityDesignationId }
          : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedBy: actor.userAccountId,
      },
      tx,
    );

    const changed = diffFields(before, after);
    if (Object.keys(changed).length > 0) {
      await recordAudit(
        actor,
        [{ entityType: ENTITY_DESIGNATION, entityId: after.id, action: 'UPDATE', changedFields: changed }],
        tx,
      );
    }

    return ok(toDesignationView(after));
  });
}

export async function createGrade(actor: Actor, input: CreateGradeInput): Promise<Result<GradeView>> {
  const allowed = requirePermission(actor, PERMISSIONS.GRADE_MANAGE);
  if (isErr(allowed)) return allowed;

  const code = validateCode(input.code);
  if (isErr(code)) return code;

  return withTransaction(async (tx) => {
    const row = await insertGrade(
      {
        code: code.data,
        name: input.name.trim(),
        level: input.level,
        payScaleReference: input.payScaleReference ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await recordAudit(
      actor,
      [{ entityType: ENTITY_GRADE, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );
    return ok({
      id: row.id,
      code: row.code,
      name: row.name,
      level: row.level,
      payScaleReference: row.payScaleReference,
      status: row.status,
    });
  });
}

export async function createCostCenter(
  actor: Actor,
  input: CreateCostCenterInput,
): Promise<Result<CostCenterView>> {
  const allowed = requirePermission(actor, PERMISSIONS.COST_CENTER_MANAGE);
  if (isErr(allowed)) return allowed;

  const code = validateCode(input.code);
  if (isErr(code)) return code;

  return withTransaction(async (tx) => {
    const entity = await findLegalEntity(input.legalEntityId, tx);
    if (entity === null) return err(ERROR_CODES.NOT_FOUND, 'No such legal entity.');

    const row = await insertCostCenter(
      {
        legalEntityId: input.legalEntityId,
        code: code.data,
        name: input.name.trim(),
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await recordAudit(
      actor,
      [{ entityType: ENTITY_COST_CENTER, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );
    return ok({
      id: row.id,
      legalEntityId: row.legalEntityId,
      code: row.code,
      name: row.name,
      status: row.status,
    });
  });
}

export async function createLocation(actor: Actor, input: CreateLocationInput): Promise<Result<LocationView>> {
  const allowed = requirePermission(actor, PERMISSIONS.LOCATION_MANAGE);
  if (isErr(allowed)) return allowed;

  const code = validateCode(input.code);
  if (isErr(code)) return code;

  const coordinates = validateCoordinates(input.latitude ?? null, input.longitude ?? null);
  if (isErr(coordinates)) return coordinates;

  return withTransaction(async (tx) => {
    const row = await insertLocation(
      {
        code: code.data,
        name: input.name.trim(),
        type: input.type,
        parentId: input.parentId ?? null,
        address: input.address ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        geofenceRadiusM: input.geofenceRadiusM ?? null,
        createdBy: actor.userAccountId,
        updatedBy: actor.userAccountId,
      },
      tx,
    );
    await recordAudit(
      actor,
      [{ entityType: ENTITY_LOCATION, entityId: row.id, action: 'CREATE', changedFields: fieldsOnCreate(row) }],
      tx,
    );
    return ok({
      id: row.id,
      code: row.code,
      name: row.name,
      type: row.type,
      parentId: row.parentId,
      address: row.address,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      geofenceRadiusM: row.geofenceRadiusM,
      status: row.status,
    });
  });
}
