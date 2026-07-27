/**
 * Template rendering. Pure — no I/O, no Prisma, no React (CLAUDE.md §6).
 *
 * Deliberately the smallest thing that works: `{{placeholder}}` substitution
 * and nothing else. No conditionals, no loops, no expressions. A template
 * language in a notification system becomes a second, untested program that HR
 * can edit, and the failure mode is a leave approval that silently notifies
 * nobody.
 */

export const NOTIFICATION_TEMPLATES = {
  LEAVE_SUBMITTED: 'leave.application.submitted',
  LEAVE_APPROVED: 'leave.application.approved',
  LEAVE_REJECTED: 'leave.application.rejected',
  LEAVE_RETURNED: 'leave.application.returned',
  LEAVE_CANCELLED: 'leave.application.cancelled',
  APPROVAL_PENDING: 'approval.request.pending',
  APPROVAL_REMINDER: 'approval.request.reminder',
  DOCUMENT_EXPIRING: 'document.expiring',
  PROBATION_REVIEW_DUE: 'affiliation.probation.review_due',
  EMPLOYMENT_CONFIRMED: 'affiliation.employment.confirmed',
  BALANCE_ADJUSTED: 'leave.balance.adjusted',
} as const;

export type NotificationTemplateCode =
  (typeof NOTIFICATION_TEMPLATES)[keyof typeof NOTIFICATION_TEMPLATES];

export type TemplatePayload = Readonly<Record<string, string | number | null | undefined>>;

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

/**
 * Substitutes `{{placeholders}}`.
 *
 * A placeholder with no value renders as `—` rather than as the literal
 * `{{name}}` or as an empty gap. A notification reading "Your leave from — to —
 * was approved" is obviously broken; one reading "from  to " looks like a
 * formatting quirk and gets ignored.
 */
export function render(template: string, payload: TemplatePayload): string {
  return template.replace(PLACEHOLDER, (_match, key: string) => {
    const value = payload[key];
    if (value === null || value === undefined || value === '') return '—';
    return String(value);
  });
}

/** Placeholder names a template uses. Lets the editor show what it needs. */
export function placeholdersIn(template: string): readonly string[] {
  return [...new Set([...template.matchAll(PLACEHOLDER)].map((match) => match[1] as string))];
}

/** Placeholders the payload does not supply. Surfaced as a warning, never as a failure. */
export function missingPlaceholders(template: string, payload: TemplatePayload): readonly string[] {
  return placeholdersIn(template).filter((key) => {
    const value = payload[key];
    return value === null || value === undefined || value === '';
  });
}

export interface RenderedNotification {
  readonly subject: string;
  readonly body: string;
  readonly missing: readonly string[];
}

export function renderTemplate(
  template: { subjectTemplate: string; bodyTemplate: string },
  payload: TemplatePayload,
): RenderedNotification {
  return {
    subject: render(template.subjectTemplate, payload),
    body: render(template.bodyTemplate, payload),
    missing: [
      ...new Set([
        ...missingPlaceholders(template.subjectTemplate, payload),
        ...missingPlaceholders(template.bodyTemplate, payload),
      ]),
    ],
  };
}

/**
 * The fallback used when a template code has no row.
 *
 * A missing template must not fail the transaction that triggered it
 * (CLAUDE.md §5, Phase 5). Sending something plain and flagging it is better
 * than sending nothing and rolling back a leave approval.
 */
export function fallbackFor(code: string, payload: TemplatePayload): RenderedNotification {
  const summary = Object.entries(payload)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join('\n');

  return {
    subject: `Notification: ${code}`,
    body: `No template is configured for ${code}, so here are the details as recorded.\n\n${summary}`,
    missing: [],
  };
}
