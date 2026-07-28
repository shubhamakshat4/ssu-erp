/**
 * business/employee — Employee master (Release 1)
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Only what leave and approvals need. The full profile is Release 3.
 *
 * Creating an employee publishes `affiliation.employment.started` rather than
 * calling business/leave to credit the initial balance: business modules do not
 * call each other (rule 5). Phase 11 subscribes.
 */
export {
  runProbationCheck,
  type EmployeeJobOutcome,
} from '@/modules/business/employee/application/employee-jobs.service';

export {
  commitEmployeeImport,
  createEmployee,
  getCorrectionRequests,
  getEmployeeProfile,
  getEmploymentStatus,
  getProbationsDue,
  importTemplateCsv,
  recordConfirmation,
  requestCorrection,
  resolveCorrection,
  searchEmployees,
  validateEmployeeImport,
  type CreateEmployeeInput,
  type CreatedEmployee,
  type EmployeeProfileView,
  type EmployeeSearchInput,
  type EmployeeSummary,
  type ImportOutcome,
  type ImportPreview,
} from '@/modules/business/employee/application/employee.service';

export { parseCsv, toCsv } from '@/modules/business/employee/domain/csv';

export {
  IMPORT_COLUMNS,
  REQUIRED_COLUMNS,
  probationEndFor,
  validateImport,
  type ImportRow,
  type ImportRowError,
  type ImportValidation,
} from '@/modules/business/employee/domain/import';
