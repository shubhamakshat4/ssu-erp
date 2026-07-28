/**
 * The permission registry.
 *
 * Codes are `module.resource.action`. Logic branches on these and never on a
 * role name (CLAUDE.md guardrail 5): roles are configuration that HR will
 * change, permissions are the contract the code is written against.
 *
 * Phase 3 seeds these into the `permission` table and maps them to roles. They
 * live here as a frozen list so that a typo in a permission code is a
 * compile-time error rather than a silent authorisation bypass — a mistyped
 * code checked against a database would simply never match, and never matching
 * looks exactly like "correctly denied".
 */

import { AUDIT_PERMISSIONS } from '@/modules/platform/audit/api';

export const PERMISSIONS = {
  // platform/identity
  PERSON_READ: 'identity.person.read',
  PERSON_CREATE: 'identity.person.create',
  PERSON_UPDATE: 'identity.person.update',
  PERSON_UNMASK: 'identity.person.unmask',
  PERSON_IDENTIFIER_READ: 'identity.identifier.read',
  PERSON_IDENTIFIER_MANAGE: 'identity.identifier.manage',
  PERSON_IDENTIFIER_UNMASK: 'identity.identifier.unmask',
  PERSON_ADDRESS_MANAGE: 'identity.address.manage',

  // platform/affiliation
  AFFILIATION_READ: 'affiliation.affiliation.read',
  AFFILIATION_CREATE: 'affiliation.affiliation.create',
  AFFILIATION_UPDATE: 'affiliation.affiliation.update',
  AFFILIATION_CLOSE: 'affiliation.affiliation.close',
  ASSIGNMENT_READ: 'affiliation.assignment.read',
  ASSIGNMENT_CREATE: 'affiliation.assignment.create',
  EMPLOYMENT_STATUS_READ: 'affiliation.status.read',
  EMPLOYMENT_STATUS_CHANGE: 'affiliation.status.change',

  // platform/organisation
  ORG_UNIT_READ: 'organisation.org_unit.read',
  ORG_UNIT_MANAGE: 'organisation.org_unit.manage',
  DESIGNATION_READ: 'organisation.designation.read',
  DESIGNATION_MANAGE: 'organisation.designation.manage',
  GRADE_MANAGE: 'organisation.grade.manage',
  COST_CENTER_MANAGE: 'organisation.cost_center.manage',
  LOCATION_MANAGE: 'organisation.location.manage',
  LEGAL_ENTITY_READ: 'organisation.legal_entity.read',
  LEGAL_ENTITY_MANAGE: 'organisation.legal_entity.manage',

  // platform/calendar
  CALENDAR_READ: 'calendar.calendar.read',
  CALENDAR_MANAGE: 'calendar.calendar.manage',

  // platform/approval
  APPROVAL_READ: 'approval.request.read',
  APPROVAL_SUBMIT: 'approval.request.submit',
  APPROVAL_ACT: 'approval.request.act',
  APPROVAL_DELEGATE: 'approval.delegation.manage',
  APPROVAL_MANAGE: 'approval.workflow.manage',

  // platform/document
  DOCUMENT_READ: 'document.document.read',
  DOCUMENT_UPLOAD: 'document.document.upload',
  DOCUMENT_MANAGE: 'document.document.manage',

  // platform/notification
  NOTIFICATION_READ_ALL: 'notification.notification.read_all',
  NOTIFICATION_MANAGE: 'notification.template.manage',

  // platform/masterdata
  NUMBERING_SCHEME_READ: 'masterdata.numbering.read',
  NUMBERING_SCHEME_MANAGE: 'masterdata.numbering.manage',
  JOB_READ: 'masterdata.job.read',
  JOB_RUN: 'masterdata.job.run',

  // platform/audit
  // Owned by platform/audit, so the two cannot drift apart.
  AUDIT_READ: AUDIT_PERMISSIONS.LOG_READ,

  // business/employee
  EMPLOYEE_READ: 'employee.employee.read',
  EMPLOYEE_CREATE: 'employee.employee.create',
  EMPLOYEE_UPDATE: 'employee.employee.update',
  EMPLOYEE_IMPORT: 'employee.employee.import',
  EMPLOYEE_BANK_UNMASK: 'employee.bank.unmask',

  // business/leave
  LEAVE_TYPE_READ: 'leave.leave_type.read',
  LEAVE_TYPE_MANAGE: 'leave.leave_type.manage',
  LEAVE_APPLY: 'leave.application.apply',
  LEAVE_READ_ALL: 'leave.application.read_all',
  LEAVE_APPLY_ON_BEHALF: 'leave.application.apply_on_behalf',
  LEAVE_CANCEL_ANY: 'leave.application.cancel_any',
  LEAVE_BALANCE_READ: 'leave.balance.read',
  LEAVE_BALANCE_ADJUST: 'leave.balance.adjust',

  // platform/access — administering access itself
  ROLE_READ: 'access.role.read',
  ROLE_MANAGE: 'access.role.manage',
  ROLE_ASSIGN: 'access.role.assign',
  USER_ACCOUNT_READ: 'access.user_account.read',
  USER_ACCOUNT_MANAGE: 'access.user_account.manage',
  /** Inspect another user's effective permissions without acting as them. */
  VIEW_AS: 'access.user_account.view_as',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: readonly PermissionCode[] = Object.freeze(Object.values(PERMISSIONS));

/**
 * How far a role assignment reaches.
 *
 * Scope is applied in the query, never by filtering results after fetching
 * (Phase 3 rule). A HOD with ORG_UNIT scope must not be able to page through
 * the whole university and have rows removed on the way out — the count would
 * still leak, and one missed filter would leak the rows.
 */
export const SCOPE_TYPES = ['GLOBAL', 'LEGAL_ENTITY', 'ORG_UNIT', 'SELF'] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export interface PermissionScope {
  readonly type: ScopeType;
  /** Legal entity or org unit id, depending on `type`. Null for GLOBAL and SELF. */
  readonly id: string | null;
}
