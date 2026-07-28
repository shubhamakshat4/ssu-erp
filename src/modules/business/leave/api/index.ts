/**
 * business/leave — Configuration, rules engine, application, balance (Release 1)
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Phase 8 exposes the configuration: the leave types, their eligibility rules
 * and the combination matrix. Everything the rules engine decides in Phase 9 is
 * read from here, which is what keeps the policy in the database rather than in
 * the code.
 */
export {
  createLeaveType,
  getCombinationMatrix,
  getConfigurationAudit,
  getFallbackChain,
  getLeaveType,
  getLeaveTypes,
  isCombinationAllowed,
  setCombination,
  updateLeaveTypeConfig,
  type CombinationCell,
  type CombinationMatrix,
  type EligibilityRuleInput,
  type LeaveTypeInput,
} from '@/modules/business/leave/application/leave-config.service';

export {
  resetDemoActivity,
  type DemoResetOutcome,
} from '@/modules/business/leave/application/demo-reset.service';

export {
  getBalanceReport,
  getHeadcountBreakdown,
  getLeaveRegister,
  getLeaveTrend,
  getTeamSnapshot,
  type BalanceReportRow,
  type RegisterRow,
  type ReportFilters,
  type ReportSubject,
  type TeamSnapshot,
  type TrendPoint,
} from '@/modules/business/leave/application/leave-report.service';

export {
  reconcileBalances,
  rebuildBalances,
  runAnnualCredit,
  runCompOffExpiry,
  runMonthlyAccrual,
  runYearEndProcessing,
  type BalanceDiscrepancy,
  type JobOutcome,
  type ReconciliationResult,
} from '@/modules/business/leave/application/leave-jobs.service';

export {
  registerLeaveSubscriptions,
  resetLeaveSubscriptions,
} from '@/modules/business/leave/application/leave-subscriptions';

export {
  LEAVE_APPLICATION_STATUSES,
  applyApprovalDecision,
  cancelApplication,
  exerciseDiscretion,
  getApplication,
  getApproverContext,
  previewApplication,
  searchLeave,
  submitApplication,
  type ApplyInput,
  type ApproverContext,
  type LeaveApplicationDayView,
  type LeaveApplicationPreview,
  type LeaveApplicationStatus,
  type LeaveApplicationView,
  type LeaveSearchInput,
} from '@/modules/business/leave/application/leave-application.service';

export {
  LEAVE_TRANSACTION_TYPES,
  adjustBalance,
  getBalances,
  getLedger,
  type LeaveBalanceView,
  type LedgerEntryView,
  type LeaveTransactionType,
} from '@/modules/business/leave/application/leave-ledger.service';

export {
  allocateDaysToPlan,
  type AllocatedDay,
} from '@/modules/business/leave/domain/overflow';

export {
  applyCap,
  calculateAccrual,
  calculateEncashment,
  calculateProration,
  calculateYearEnd,
  hasLapsed,
  lapseDateFor,
  roundToHalf,
  type AccrualEntry,
  type AccrualResult,
  type CapResult,
  type EncashmentResult,
  type ProrationResult,
  type YearEndResult,
} from '@/modules/business/leave/domain/accrual';

export {
  HALF_DAY_SESSIONS,
  LEAVE_DAY_TYPES,
  calculateLeaveDays,
  type ClassifiedDay,
  type HalfDayRequest,
  type HalfDaySession,
  type LeaveDayCalculation,
  type LeaveDayDetail,
  type LeaveDayType,
} from '@/modules/business/leave/domain/day-count';

export {
  evaluateEligibility,
  getEligibleLeaveTypes,
  serviceMonths,
  serviceYears,
  type EligibilitySubject,
  type EligibilityVerdict,
} from '@/modules/business/leave/domain/eligibility';

export {
  applyConsecutiveLimit,
  describeOverflowPlan,
  resolveOverflow,
  toOverflowChain,
  type ConsecutiveLimitOutcome,
  type OverflowPlan,
  type OverflowSegment,
  type OverflowStep,
} from '@/modules/business/leave/domain/overflow';

export {
  VALIDATION_SEVERITIES,
  abutsOrOverlaps,
  validateApplication,
  type ApplicationInput,
  type NeighbouringLeave,
  type ValidationContext,
  type ValidationProblem,
  type ValidationResult,
  type ValidationSeverity,
} from '@/modules/business/leave/domain/validation';

export {
  checkVacationQuota,
  type QuotaInput,
  type QuotaResult,
} from '@/modules/business/leave/domain/vacation-quota';

export {
  CADRE_ENFORCEMENTS,
  CREDIT_METHODS,
  ENTITLEMENT_SOURCES,
  LAPSE_RULES,
  LEAVE_TYPE_STATUSES,
  OVERFLOW_BEHAVIOURS,
  PRORATION_METHODS,
  admitsCadre,
  isSelfPair,
  orderPair,
  resolveFallbackChain,
  validateLeaveTypeConfig,
  type CadreEnforcement,
  type ConfigProblem,
  type CreditMethod,
  type EntitlementSource,
  type LapseRule,
  type LeaveEligibilityRule,
  type LeaveTypeConfig,
  type LeaveTypeStatus,
  type OverflowBehaviour,
  type ProrationMethod,
} from '@/modules/business/leave/domain/leave-type';
