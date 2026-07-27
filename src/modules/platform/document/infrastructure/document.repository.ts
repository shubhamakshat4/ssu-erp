import type { Prisma } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export async function findDocumentById(id: string, tx?: Tx) {
  return handle(tx).document.findFirst({ where: { id, deletedAt: null } });
}

/**
 * Every version of a category, newest first.
 *
 * Superseded versions are returned alongside the current one: an old medical
 * certificate is evidence of what was submitted at the time, and hiding it
 * would make the audit trail incomplete.
 */
export async function listDocumentsFor(
  ownerType: string,
  ownerId: string,
  options: { category?: string; includeSuperseded?: boolean } = {},
  tx?: Tx,
) {
  const where: Prisma.DocumentWhereInput = { ownerType, ownerId, deletedAt: null };
  if (options.category !== undefined) where.category = options.category;
  if (options.includeSuperseded !== true) where.status = 'ACTIVE';

  return handle(tx).document.findMany({
    where,
    orderBy: [{ category: 'asc' }, { version: 'desc' }],
    // Bytes are never loaded by a list query; a page of 5 MB PDFs would be
    // 5 MB of memory per row for a filename nobody clicked.
    omit: { content: true },
  });
}

export async function findActiveInCategory(ownerType: string, ownerId: string, category: string, tx?: Tx) {
  return handle(tx).document.findFirst({
    where: { ownerType, ownerId, category, status: 'ACTIVE', deletedAt: null },
    omit: { content: true },
  });
}

export async function insertDocument(data: Prisma.DocumentUncheckedCreateInput, tx?: Tx) {
  return handle(tx).document.create({ data, omit: { content: true } });
}

export async function markSuperseded(id: string, updatedBy: string | null, tx?: Tx) {
  return handle(tx).document.update({
    where: { id },
    data: { status: 'SUPERSEDED', updatedBy },
    omit: { content: true },
  });
}

/** Documents expiring within a window. Drives the expiry job and its notifications. */
export async function findExpiringDocuments(from: Date, to: Date, tx?: Tx) {
  return handle(tx).document.findMany({
    where: { status: 'ACTIVE', deletedAt: null, expiresOn: { gte: from, lte: to } },
    orderBy: { expiresOn: 'asc' },
    omit: { content: true },
  });
}
