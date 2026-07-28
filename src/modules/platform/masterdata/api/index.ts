/**
 * platform/masterdata — Reference codes, numbering schemes, bulk import
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Phase 1 provides numbering, because CLAUDE.md §4 requires that every
 * user-visible identifier come from here rather than from application code.
 * Phase 7 adds reference codes and bulk import.
 */
export {
  JOB_RUN_STATUSES,
  JobRunRecorder,
  getJobRun,
  getJobRuns,
  runJob,
  type JobLogEntry,
  type JobRunStatus,
  type JobRunView,
} from '@/modules/platform/masterdata/application/job-run.service';

export {
  allocateNumber,
  getNumberingSchemes,
} from '@/modules/platform/masterdata/application/allocate-number';
export {
  NUMBERING_SCHEMES,
  formatNumber,
  type NumberFormat,
  type NumberingSchemeCode,
} from '@/modules/platform/masterdata/domain/numbering';
