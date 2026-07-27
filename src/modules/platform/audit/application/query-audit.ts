import { DEFAULT_PAGE_SIZE, ERROR_CODES, err, isErr, ok, paginated, type Paginated, type Result } from '@/lib/result';
import type { AuditActionName } from '@/modules/platform/audit/application/record-audit';
import {
  AUDIT_PERMISSIONS,
  canReadAuditLog,
  type AuditReader,
} from '@/modules/platform/audit/domain/permissions';
import { queryAuditRows, type AuditQueryFilters } from '@/modules/platform/audit/infrastructure/audit.repository';

export interface AuditEntryView {
  readonly id: string;
  readonly occurredAt: Date;
  readonly actorUserId: string | null;
  readonly actorAffiliationId: string | null;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: AuditActionName;
  readonly changedFields: Record<string, { old: unknown; new: unknown }> | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

export interface AuditSearchInput {
  readonly entityType?: string;
  /** Several entity types at once, where one screen spans more than one table. */
  readonly entityTypes?: readonly string[];
  readonly entityId?: string;
  readonly actorUserId?: string;
  readonly action?: AuditActionName;
  readonly from?: Date;
  readonly to?: Date;
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * Queries the audit log.
 *
 * Reading the audit log is itself a privileged act — it contains who looked at
 * whose Aadhaar — so it needs its own permission rather than riding on whatever
 * permission covers the underlying record.
 */
export async function searchAuditLog(
  reader: AuditReader,
  input: AuditSearchInput,
): Promise<Result<Paginated<AuditEntryView>>> {
  if (!canReadAuditLog(reader)) {
    return err(ERROR_CODES.PERMISSION_DENIED, 'You do not have permission to read the audit log.', [
      { message: `requires ${AUDIT_PERMISSIONS.LOG_READ}` },
    ]);
  }

  const filters: AuditQueryFilters = {
    ...(input.entityType !== undefined ? { entityType: input.entityType } : {}),
    ...(input.entityTypes !== undefined ? { entityTypes: input.entityTypes } : {}),
    ...(input.entityId !== undefined ? { entityId: input.entityId } : {}),
    ...(input.actorUserId !== undefined ? { actorUserId: input.actorUserId } : {}),
    ...(input.action !== undefined ? { action: input.action } : {}),
    ...(input.from !== undefined ? { from: input.from } : {}),
    ...(input.to !== undefined ? { to: input.to } : {}),
    page: input.page ?? 1,
    pageSize: input.pageSize ?? DEFAULT_PAGE_SIZE,
  };

  const { rows, total, page, pageSize } = await queryAuditRows(filters);

  return ok(
    paginated(
      rows.map((row) => ({
        id: row.id,
        occurredAt: row.occurredAt,
        actorUserId: row.actorUserId,
        actorAffiliationId: row.actorAffiliationId,
        entityType: row.entityType,
        entityId: row.entityId,
        action: row.action,
        changedFields: row.changedFields as Record<string, { old: unknown; new: unknown }> | null,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
      })),
      { page, pageSize, total },
    ),
  );
}

/**
 * Everything that ever happened to one record, oldest first.
 *
 * This is the "trace one leave application end to end" view the demo narrative
 * closes on: who applied, who approved, what changed, when.
 */
export async function getEntityTimeline(
  reader: AuditReader,
  entityType: string,
  entityId: string,
): Promise<Result<readonly AuditEntryView[]>> {
  const result = await searchAuditLog(reader, { entityType, entityId, pageSize: 200 });
  if (isErr(result)) return result;
  return ok([...result.data.data].reverse());
}
