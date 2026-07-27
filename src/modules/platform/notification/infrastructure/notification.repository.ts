import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function findTemplate(code: string, tx?: Tx) {
  return handle(tx).notificationTemplate.findFirst({
    where: { code, status: 'ACTIVE', deletedAt: null },
  });
}

export async function listTemplates(tx?: Tx) {
  return handle(tx).notificationTemplate.findMany({
    where: { deletedAt: null },
    orderBy: { code: 'asc' },
  });
}

export async function upsertTemplate(
  input: { code: string; subjectTemplate: string; bodyTemplate: string; channel?: 'IN_APP' | 'EMAIL' | 'SMS' },
  tx?: Tx,
) {
  return handle(tx).notificationTemplate.upsert({
    where: { code: input.code },
    update: {
      subjectTemplate: input.subjectTemplate,
      bodyTemplate: input.bodyTemplate,
      ...(input.channel === undefined ? {} : { channel: input.channel }),
    },
    create: {
      code: input.code,
      subjectTemplate: input.subjectTemplate,
      bodyTemplate: input.bodyTemplate,
      channel: input.channel ?? 'IN_APP',
    },
  });
}

export async function insertNotification(data: Prisma.NotificationUncheckedCreateInput, tx?: Tx) {
  return handle(tx).notification.create({ data });
}

export interface NotificationFilters {
  readonly recipientPersonId?: string;
  readonly unreadOnly?: boolean;
  readonly page: number;
  readonly pageSize: number;
}

export async function listNotifications(filters: NotificationFilters, tx?: Tx) {
  const db = handle(tx);
  const page = Math.max(filters.page, 1);
  const pageSize = filters.pageSize;

  const where: Prisma.NotificationWhereInput = { deletedAt: null };
  if (filters.recipientPersonId !== undefined) where.recipientPersonId = filters.recipientPersonId;
  if (filters.unreadOnly === true) where.readAt = null;

  const [rows, total] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { queuedAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.notification.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}

export async function countUnread(recipientPersonId: string, tx?: Tx) {
  return handle(tx).notification.count({
    where: { recipientPersonId, readAt: null, deletedAt: null },
  });
}

export async function markRead(id: string, recipientPersonId: string, tx?: Tx) {
  // Scoped to the recipient in the query: marking somebody else's notification
  // read is not a thing anyone should be able to do by guessing an id.
  return handle(tx).notification.updateMany({
    where: { id, recipientPersonId, readAt: null },
    data: { readAt: new Date(), status: 'READ' },
  });
}

export async function markAllRead(recipientPersonId: string, tx?: Tx) {
  return handle(tx).notification.updateMany({
    where: { recipientPersonId, readAt: null, deletedAt: null },
    data: { readAt: new Date(), status: 'READ' },
  });
}
