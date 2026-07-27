import { Prisma, type AuditAction } from '@prisma/client';

import { handle, type Tx } from '@/lib/unit-of-work';

export interface AuditRow {
  readonly actorUserId: string | null;
  readonly actorAffiliationId: string | null;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: AuditAction;
  readonly changedFields: Record<string, unknown> | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly requestId: string | null;
}

/**
 * Forces a value into something Postgres will accept as jsonb.
 *
 * The diff carries `unknown` values by design — it compares arbitrary columns —
 * and a Date or an undefined reaching the driver raises an unhelpful error at
 * write time. Round-tripping through JSON here means a malformed audit payload
 * cannot fail the mutation it is recording.
 */
function asJson(value: Record<string, unknown> | null): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function insertAuditRows(rows: readonly AuditRow[], tx?: Tx): Promise<void> {
  if (rows.length === 0) return;
  await handle(tx).auditLog.createMany({
    data: rows.map((row) => ({
      actorUserId: row.actorUserId,
      actorAffiliationId: row.actorAffiliationId,
      entityType: row.entityType,
      entityId: row.entityId,
      action: row.action,
      changedFields: asJson(row.changedFields),
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      requestId: row.requestId,
    })),
  });
}

export interface AuditQueryFilters {
  readonly entityType?: string;
  /** Several entity types at once — a configuration screen spanning three tables. */
  readonly entityTypes?: readonly string[];
  readonly entityId?: string;
  readonly actorUserId?: string;
  readonly action?: AuditAction;
  readonly from?: Date;
  readonly to?: Date;
  readonly page: number;
  readonly pageSize: number;
}

/** Newest first — the audit viewer is almost always answering "what just happened". */
export async function queryAuditRows(filters: AuditQueryFilters, tx?: Tx) {
  const db = handle(tx);
  const page = Math.max(filters.page, 1);
  const pageSize = filters.pageSize;

  const where: Prisma.AuditLogWhereInput = {};
  if (filters.entityType !== undefined) where.entityType = filters.entityType;
  else if (filters.entityTypes !== undefined) where.entityType = { in: [...filters.entityTypes] };
  if (filters.entityId !== undefined) where.entityId = filters.entityId;
  if (filters.actorUserId !== undefined) where.actorUserId = filters.actorUserId;
  if (filters.action !== undefined) where.action = filters.action;
  if (filters.from !== undefined || filters.to !== undefined) {
    where.occurredAt = {
      ...(filters.from !== undefined ? { gte: filters.from } : {}),
      ...(filters.to !== undefined ? { lte: filters.to } : {}),
    };
  }

  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: { occurredAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.auditLog.count({ where }),
  ]);

  return { rows, total, page, pageSize };
}
