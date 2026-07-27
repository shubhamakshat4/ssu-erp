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
