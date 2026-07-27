/**
 * platform/affiliation — Affiliation, assignment, employment status history
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * `resolveStatusAsOf` is the only way to read employment status. Leave
 * eligibility depends on it, and inferring it from an affiliation's status
 * column answers a different question.
 */
export {
  addAssignment,
  changeEmploymentCategory,
  changeEmploymentStatus,
  closeAffiliation,
  createAffiliation,
  getActiveAffiliationIdsForPeople,
  getActiveAffiliationsForPerson,
  getAffiliationsHoldingDesignation,
  getAffiliation,
  getAffiliationsForPerson,
  getAssignmentHistory,
  getHeadcountByOrgUnit,
  getPersonIdsInScope,
  getReportingChain,
  getStatusHistory,
  getSupervisorsAsOf,
  resolveAssignmentAsOf,
  resolveStatusAsOf,
  searchAffiliations,
} from '@/modules/platform/affiliation/application/affiliation.service';

export {
  AFFILIATION_STATUSES,
  AFFILIATION_TYPES,
  ASSIGNMENT_CHANGE_REASONS,
  ASSIGNMENT_TYPES,
  CADRES,
  EMPLOYMENT_CATEGORIES,
  EMPLOYMENT_STATUSES,
  MAX_REPORTING_DEPTH,
  serviceYearsOn,
} from '@/modules/platform/affiliation/domain/affiliation';

export type {
  AffiliationSearchInput,
  AffiliationStatus,
  AffiliationType,
  AffiliationView,
  AssignmentChangeReason,
  AssignmentType,
  AssignmentView,
  Cadre,
  ChangeCategoryInput,
  ChangeEmploymentStatusInput,
  CloseAffiliationInput,
  CreateAffiliationInput,
  CreateAssignmentInput,
  EmploymentCategory,
  EmploymentStatus,
  EmploymentStatusView,
  ReportingChainEntry,
  ReportingChainView,
} from '@/modules/platform/affiliation/api/affiliation.types';
