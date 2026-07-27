/**
 * Notification templates.
 *
 * Configuration, not demo data: without these the system sends fallbacks that
 * read like a debug dump. Placeholders are `{{name}}` and nothing else — a
 * template language HR can edit becomes a second untested program, and its
 * failure mode is a leave approval that silently notifies nobody.
 */
import type { PrismaClient } from '@prisma/client';

import { NOTIFICATION_TEMPLATES } from '../../src/modules/platform/notification/api';

const T = NOTIFICATION_TEMPLATES;

const TEMPLATES = [
  {
    code: T.LEAVE_SUBMITTED,
    subjectTemplate: '{{leaveType}} application submitted for {{fromDate}} to {{toDate}}',
    bodyTemplate:
      'Your application for {{days}} day(s) of {{leaveType}}, from {{fromDate}} to {{toDate}}, has been submitted.\n\n' +
      'It is with {{approver}} for approval. You will be notified when a decision is made.',
  },
  {
    code: T.LEAVE_APPROVED,
    subjectTemplate: '{{leaveType}} approved for {{fromDate}} to {{toDate}}',
    bodyTemplate:
      'Your application for {{days}} day(s) of {{leaveType}}, from {{fromDate}} to {{toDate}}, has been approved by {{approver}}.\n\n' +
      'Balance remaining: {{balanceAfter}} day(s).\n\n{{comments}}',
  },
  {
    code: T.LEAVE_REJECTED,
    subjectTemplate: '{{leaveType}} not approved for {{fromDate}} to {{toDate}}',
    bodyTemplate:
      'Your application for {{leaveType}} from {{fromDate}} to {{toDate}} was not approved by {{approver}}.\n\n' +
      'Reason given: {{comments}}\n\nNo days have been deducted from your balance.',
  },
  {
    code: T.LEAVE_RETURNED,
    subjectTemplate: '{{leaveType}} application returned for correction',
    bodyTemplate:
      'Your application for {{leaveType}} from {{fromDate}} to {{toDate}} has been returned by {{approver}}.\n\n' +
      'What needs changing: {{comments}}\n\nAmend and resubmit it from My Leave.',
  },
  {
    code: T.LEAVE_CANCELLED,
    subjectTemplate: '{{leaveType}} cancelled for {{fromDate}} to {{toDate}}',
    bodyTemplate:
      'Your approved {{leaveType}} from {{fromDate}} to {{toDate}} has been cancelled by {{actor}}.\n\n' +
      'Reason: {{reason}}\n\n{{days}} day(s) have been returned to your balance.',
  },
  {
    code: T.APPROVAL_PENDING,
    subjectTemplate: '{{applicant}} has applied for {{leaveType}} — your approval is needed',
    bodyTemplate:
      '{{applicant}} ({{designation}}, {{department}}) has applied for {{days}} day(s) of {{leaveType}}, ' +
      'from {{fromDate}} to {{toDate}}.\n\nReason given: {{reason}}\n\nOpen My Approvals to decide.',
  },
  {
    code: T.APPROVAL_REMINDER,
    subjectTemplate: 'Reminder: {{applicant}}’s {{leaveType}} has been waiting {{daysWaiting}} day(s)',
    bodyTemplate:
      '{{applicant}}’s application for {{leaveType}} from {{fromDate}} to {{toDate}} has been awaiting your ' +
      'decision for {{daysWaiting}} day(s), past the {{slaHours}}-hour service level.\n\nOpen My Approvals to decide.',
  },
  {
    code: T.DOCUMENT_EXPIRING,
    subjectTemplate: '{{category}} expires in {{daysRemaining}} day(s)',
    bodyTemplate:
      'The document “{{fileName}}” ({{category}}) held against your record expires on {{expiresOn}}, ' +
      'in {{daysRemaining}} day(s).\n\nPlease upload a current one.',
  },
  {
    code: T.PROBATION_REVIEW_DUE,
    subjectTemplate: 'Probation review due for {{employee}} on {{dueDate}}',
    bodyTemplate:
      '{{employee}} ({{designation}}, {{department}}) joined on {{joiningDate}} and their probation review ' +
      'falls due on {{dueDate}}.\n\nConfirm, extend or record the outcome from their record.',
  },
  {
    code: T.EMPLOYMENT_CONFIRMED,
    subjectTemplate: 'Your employment has been confirmed',
    bodyTemplate:
      'Your probation ended on {{effectiveFrom}} and your employment is now confirmed.\n\n' +
      'Earned leave accrued during probation is now available to take.',
  },
  {
    code: T.BALANCE_ADJUSTED,
    subjectTemplate: '{{leaveType}} balance adjusted by {{days}} day(s)',
    bodyTemplate:
      'Your {{leaveType}} balance has been adjusted by {{days}} day(s) by {{actor}}.\n\n' +
      'Reason: {{reason}}\n\nBalance now: {{balanceAfter}} day(s). The change appears in your ledger.',
  },
];

export async function seedNotificationTemplates(db: PrismaClient): Promise<void> {
  for (const template of TEMPLATES) {
    await db.notificationTemplate.upsert({
      where: { code: template.code },
      update: { subjectTemplate: template.subjectTemplate, bodyTemplate: template.bodyTemplate },
      create: { ...template, channel: 'IN_APP', locale: 'en', status: 'ACTIVE' },
    });
  }
  console.log(`  ${TEMPLATES.length} notification templates`);
}
