/**
 * The seeded roles, and which permissions each carries.
 *
 * This is *configuration expressed as a default*, not a constant: HR edits the
 * permission matrix in the role editor, and this file only decides what a fresh
 * database starts with. Nothing in the codebase may branch on a role code
 * (CLAUDE.md guardrail 5) — the codes exist so the seeder and the demo logins
 * can name a role, and for nothing else.
 */
import { PERMISSIONS, type PermissionCode } from '@/modules/platform/access/domain/permissions';

export const ROLE_CODES = [
  'SYSTEM_ADMIN',
  'HR_MANAGER',
  'HR_EXECUTIVE',
  'VICE_CHANCELLOR',
  'REGISTRAR',
  'DIRECTOR_OPERATIONS',
  'DEAN',
  'HOD',
  'EMPLOYEE',
  'COMMITTEE_MEMBER',
  'FINANCE',
  'COMPLIANCE_OFFICER',
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

const P = PERMISSIONS;

/** Everything an ordinary employee may do, about themselves. */
const EMPLOYEE: PermissionCode[] = [
  P.PERSON_READ,
  P.AFFILIATION_READ,
  P.ASSIGNMENT_READ,
  P.EMPLOYMENT_STATUS_READ,
  P.ORG_UNIT_READ,
  P.DESIGNATION_READ,
  P.CALENDAR_READ,
  P.DOCUMENT_READ,
  P.APPROVAL_READ,
  P.APPROVAL_SUBMIT,
  P.EMPLOYEE_READ,
  // Everyone sees the leave rules that apply to them. A policy nobody can
  // read is one HR ends up explaining by email.
  P.LEAVE_TYPE_READ,
  // Everyone applies for their own leave and reads their own balance. Scope
  // narrows those to SELF; the permission is what makes the screen exist.
  P.LEAVE_APPLY,
  P.LEAVE_BALANCE_READ,
];

/** A line manager: their own team, plus approvals. */
const MANAGER: PermissionCode[] = [
  ...EMPLOYEE,
  P.PERSON_IDENTIFIER_READ,
  P.APPROVAL_ACT,
  P.APPROVAL_DELEGATE,
  // An approver has to see the applicant's balance and history to decide.
  P.LEAVE_READ_ALL,
];

/** Day-to-day HR operations. Sees personal identifiers masked. */
const HR_EXECUTIVE: PermissionCode[] = [
  ...MANAGER,
  P.PERSON_CREATE,
  P.PERSON_UPDATE,
  P.PERSON_ADDRESS_MANAGE,
  P.PERSON_IDENTIFIER_MANAGE,
  P.AFFILIATION_CREATE,
  P.AFFILIATION_UPDATE,
  P.ASSIGNMENT_CREATE,
  P.EMPLOYMENT_STATUS_CHANGE,
  P.DOCUMENT_UPLOAD,
  P.EMPLOYEE_CREATE,
  P.EMPLOYEE_UPDATE,
  P.EMPLOYEE_IMPORT,
];

/** Full HR. The difference from HR_EXECUTIVE is the unmask permissions. */
const HR_MANAGER: PermissionCode[] = [
  ...HR_EXECUTIVE,
  P.PERSON_UNMASK,
  P.PERSON_IDENTIFIER_UNMASK,
  P.AFFILIATION_CLOSE,
  P.ORG_UNIT_MANAGE,
  P.DESIGNATION_MANAGE,
  P.GRADE_MANAGE,
  P.COST_CENTER_MANAGE,
  P.LOCATION_MANAGE,
  P.LEGAL_ENTITY_READ,
  P.CALENDAR_MANAGE,
  P.DOCUMENT_MANAGE,
  P.NOTIFICATION_READ_ALL,
  P.NOTIFICATION_MANAGE,
  P.APPROVAL_MANAGE,
  P.EMPLOYEE_BANK_UNMASK,
  P.NUMBERING_SCHEME_READ,
  P.AUDIT_READ,
  P.JOB_READ,
  P.JOB_RUN,
  P.LEAVE_TYPE_MANAGE,
  P.LEAVE_READ_ALL,
  P.LEAVE_APPLY_ON_BEHALF,
  P.LEAVE_CANCEL_ANY,
  P.LEAVE_BALANCE_ADJUST,
];

export const ROLE_DEFINITIONS: {
  code: RoleCode;
  name: string;
  description: string;
  permissions: readonly PermissionCode[];
}[] = [
  {
    code: 'SYSTEM_ADMIN',
    name: 'System Administrator',
    description: 'Configuration, roles and the audit log. Not an HR role.',
    permissions: Object.values(P),
  },
  {
    code: 'HR_MANAGER',
    name: 'HR Manager',
    description: 'Full HR access including sensitive fields, configuration and year-end processing.',
    permissions: HR_MANAGER,
  },
  {
    code: 'HR_EXECUTIVE',
    name: 'HR Executive',
    description: 'Day-to-day HR operations. Personal identifiers stay masked.',
    permissions: HR_EXECUTIVE,
  },
  {
    code: 'VICE_CHANCELLOR',
    name: 'Vice Chancellor',
    description: 'University-wide visibility; approves Deans and senior officers.',
    permissions: [...MANAGER, P.LEGAL_ENTITY_READ],
  },
  {
    code: 'REGISTRAR',
    name: 'Executive Registrar',
    description: 'Organisation structure, committee membership and approvals.',
    permissions: [...MANAGER, P.ORG_UNIT_MANAGE, P.DESIGNATION_READ, P.LEGAL_ENTITY_READ],
  },
  {
    code: 'DIRECTOR_OPERATIONS',
    name: 'Director – Operations',
    description: 'Approves non-teaching heads of department.',
    permissions: MANAGER,
  },
  {
    code: 'DEAN',
    name: 'Dean',
    description: 'Approves teaching staff in their school; sees the vacation quota warning.',
    permissions: MANAGER,
  },
  {
    code: 'HOD',
    name: 'Head of Department',
    description: 'Their department and its sub-units only.',
    permissions: MANAGER,
  },
  {
    code: 'EMPLOYEE',
    name: 'Employee',
    description: 'Self-service. Their own record and their own leave, and nobody else’s.',
    permissions: EMPLOYEE,
  },
  {
    code: 'COMMITTEE_MEMBER',
    name: 'Committee Member',
    description: 'Sits on the High Power Committee or the Core Committee for approvals.',
    // A committee step puts one pending action in front of every member, so a
    // member must be able to act on it — and to read the sabbatical they are
    // being asked to decide. Held without APPROVAL_ACT the role could sit on a
    // committee and never vote, which no quorum rule can recover from.
    permissions: [...EMPLOYEE, P.APPROVAL_ACT, P.LEAVE_READ_ALL],
  },
  {
    code: 'FINANCE',
    name: 'Finance',
    description: 'Cost centres and encashment settlement.',
    permissions: [...EMPLOYEE, P.COST_CENTER_MANAGE, P.LEGAL_ENTITY_READ],
  },
  {
    code: 'COMPLIANCE_OFFICER',
    name: 'Compliance Officer',
    description: 'Reads the audit log and statutory records.',
    permissions: [...EMPLOYEE, P.AUDIT_READ, P.LEGAL_ENTITY_READ],
  },
];
