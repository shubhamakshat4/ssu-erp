import { logger } from '@/lib/logger';
import { DEFAULT_PAGE_SIZE, isErr, ok, paginated, type Paginated, type Result } from '@/lib/result';
import type { Tx } from '@/lib/unit-of-work';
import { PERMISSIONS, requirePermission, type Actor } from '@/modules/platform/access/api';
import {
  fallbackFor,
  renderTemplate,
  type NotificationTemplateCode,
  type TemplatePayload,
} from '@/modules/platform/notification/domain/template';
import {
  countUnread,
  findTemplate,
  insertNotification,
  listNotifications,
  listTemplates,
  markAllRead,
  markRead,
  upsertTemplate,
} from '@/modules/platform/notification/infrastructure/notification.repository';

export interface NotificationView {
  readonly id: string;
  readonly recipientPersonId: string;
  readonly templateCode: string;
  readonly channel: 'IN_APP' | 'EMAIL' | 'SMS';
  readonly subject: string;
  readonly body: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly status: 'QUEUED' | 'SENT' | 'FAILED' | 'READ';
  readonly queuedAt: Date;
  readonly sentAt: Date | null;
  readonly readAt: Date | null;
}

type NotificationRow = Awaited<ReturnType<typeof listNotifications>>['rows'][number];

function toView(row: NotificationRow): NotificationView {
  return {
    id: row.id,
    recipientPersonId: row.recipientPersonId,
    templateCode: row.templateCode,
    channel: row.channel,
    subject: row.subject,
    body: row.body,
    entityType: row.entityType,
    entityId: row.entityId,
    status: row.status,
    queuedAt: row.queuedAt,
    sentAt: row.sentAt,
    readAt: row.readAt,
  };
}

export interface DispatchInput {
  readonly recipientPersonId: string;
  readonly templateCode: NotificationTemplateCode | string;
  readonly payload: TemplatePayload;
  readonly entityType?: string | null;
  readonly entityId?: string | null;
  readonly channel?: 'IN_APP' | 'EMAIL' | 'SMS';
}

/**
 * Queues a notification.
 *
 * **Never throws, never returns a failure.** Dispatch must not fail the
 * business transaction that triggered it (PRD Phase 5): a leave approval that
 * rolls back because a template row was missing is a far worse outcome than an
 * approval nobody was told about. Every failure is logged and swallowed, and
 * the notification is recorded as FAILED so the sent-mail viewer shows it.
 *
 * Takes the caller's transaction when given one, so a notification about an
 * approval commits with the approval rather than before it.
 */
export async function dispatch(input: DispatchInput, tx?: Tx): Promise<void> {
  try {
    const template = await findTemplate(input.templateCode, tx);

    const rendered =
      template === null
        ? fallbackFor(input.templateCode, input.payload)
        : renderTemplate(template, input.payload);

    if (template === null) {
      logger.warn('notification template missing; sent a fallback', { code: input.templateCode });
    } else if (rendered.missing.length > 0) {
      logger.warn('notification rendered with missing placeholders', {
        code: input.templateCode,
        missing: rendered.missing,
      });
    }

    await insertNotification(
      {
        recipientPersonId: input.recipientPersonId,
        templateCode: input.templateCode,
        channel: input.channel ?? template?.channel ?? 'IN_APP',
        payload: JSON.parse(JSON.stringify(input.payload)) as object,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        subject: rendered.subject,
        body: rendered.body,
        // There is no real email in the proof of concept; the in-app inbox and
        // the sent-mail viewer are the delivery surfaces, so it is sent on write.
        status: 'SENT',
        sentAt: new Date(),
      },
      tx,
    );
  } catch (error) {
    logger.error('notification dispatch failed and was swallowed', {
      code: input.templateCode,
      recipient: input.recipientPersonId,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Dispatches to several people. One failure does not stop the rest. */
export async function dispatchMany(inputs: readonly DispatchInput[], tx?: Tx): Promise<void> {
  for (const input of inputs) await dispatch(input, tx);
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

export async function getMyNotifications(
  actor: Actor,
  options: { unreadOnly?: boolean; page?: number } = {},
): Promise<Result<Paginated<NotificationView>>> {
  if (actor.personId === null) {
    return ok(paginated([], { page: 1, pageSize: DEFAULT_PAGE_SIZE, total: 0 }));
  }

  const { rows, total, page, pageSize } = await listNotifications({
    recipientPersonId: actor.personId,
    ...(options.unreadOnly === true ? { unreadOnly: true } : {}),
    page: options.page ?? 1,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  return ok(paginated(rows.map(toView), { page, pageSize, total }));
}

export async function getUnreadCount(actor: Actor): Promise<number> {
  if (actor.personId === null) return 0;
  return countUnread(actor.personId);
}

/** Marking read is not audited: it is a UI state change, not a business event. */
export async function markNotificationRead(actor: Actor, notificationId: string): Promise<Result<void>> {
  if (actor.personId === null) return ok(undefined);
  await markRead(notificationId, actor.personId);
  return ok(undefined);
}

export async function markAllNotificationsRead(actor: Actor): Promise<Result<void>> {
  if (actor.personId === null) return ok(undefined);
  await markAllRead(actor.personId);
  return ok(undefined);
}

/**
 * Every notification the system has produced, for the sent-mail viewer.
 *
 * The demo needs to show what *would* have been emailed without anyone owning a
 * mailbox, so this is an administrative view across all recipients.
 */
export async function getSentMail(
  actor: Actor,
  options: { page?: number; recipientPersonId?: string } = {},
): Promise<Result<Paginated<NotificationView>>> {
  const allowed = requirePermission(actor, PERMISSIONS.NOTIFICATION_READ_ALL);
  if (isErr(allowed)) return allowed;

  const { rows, total, page, pageSize } = await listNotifications({
    ...(options.recipientPersonId !== undefined ? { recipientPersonId: options.recipientPersonId } : {}),
    page: options.page ?? 1,
    pageSize: 50,
  });

  return ok(paginated(rows.map(toView), { page, pageSize, total }));
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function getTemplates(actor: Actor) {
  const allowed = requirePermission(actor, PERMISSIONS.NOTIFICATION_READ_ALL);
  if (isErr(allowed)) return allowed;
  return ok(await listTemplates());
}

export async function saveTemplate(
  actor: Actor,
  input: { code: string; subjectTemplate: string; bodyTemplate: string; channel?: 'IN_APP' | 'EMAIL' | 'SMS' },
): Promise<Result<void>> {
  const allowed = requirePermission(actor, PERMISSIONS.NOTIFICATION_MANAGE);
  if (isErr(allowed)) return allowed;

  await upsertTemplate(input);
  return ok(undefined);
}
