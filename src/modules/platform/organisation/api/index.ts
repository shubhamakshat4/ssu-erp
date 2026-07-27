/**
 * platform/organisation — Legal entity, org unit, designation, grade, cost centre, location
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * This module depends on platform/affiliation, for headcount and for the
 * "cannot deactivate a unit with staff in it" guard. The dependency is
 * deliberately one-way: affiliation treats organisation ids as opaque UUIDs and
 * never imports from here, so the two do not form a cycle.
 * `pnpm verify:boundaries` asserts that.
 */
export {
  createCostCenter,
  createDesignation,
  createGrade,
  createLocation,
  createOrgUnit,
  getAncestorUnitIds,
  getApprovingAuthorityChain,
  getApprovingAuthorityDesignation,
  getCostCenters,
  getDescendantUnitIds,
  getDesignation,
  getDesignations,
  getGrades,
  getLegalEntities,
  getLocations,
  getOrgTree,
  getOrgUnit,
  getOrgUnitAsOf,
  getOrgUnitHistory,
  getOrganisationChoices,
  getUnitHead,
  renameOrgUnit,
  reparentOrgUnit,
  setOrgUnitStatus,
  setUnitHead,
  updateDesignation,
  type OrganisationChoices,
} from '@/modules/platform/organisation/application/organisation.service';

export {
  LOCATION_TYPES,
  MASTER_STATUSES,
  ORG_UNIT_CHANGE_REASONS,
  ORG_UNIT_TYPES,
  ancestorsOf,
  descendantsOf,
} from '@/modules/platform/organisation/domain/organisation';

export type {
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
  LocationType,
  LocationView,
  MasterStatus,
  OrgTreeNode,
  OrgUnitAsOfView,
  OrgUnitChangeReason,
  OrgUnitHistoryView,
  OrgUnitType,
  OrgUnitView,
  RenameOrgUnitInput,
  ReparentOrgUnitInput,
  SetOrgUnitStatusInput,
  SetUnitHeadInput,
  UpdateDesignationInput,
} from '@/modules/platform/organisation/api/organisation.types';
