import type { Tx } from '@/lib/unit-of-work';
import {
  diffFields,
  fieldsOnCreate,
  type ChangedFields,
  type DiffOptions,
} from '@/modules/platform/audit/domain/changed-fields';
import { insertAuditRows } from '@/modules/platform/audit/infrastructure/audit.repository';

/**
 * Who is acting, as far as audit is concerned.
 *
 * Deliberately *not* platform/access's Actor. Audit needs five fields, and
 * importing Actor would make access depend on audit and audit depend on access
 * — a cycle. Structural typing means a real Actor satisfies this without any
 * conversion at the call site.
 */
export interface AuditActor {
  readonly userAccountId: string | null;
  readonly affiliationId: string | null;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly requestId?: string | null;
}

export type AuditActionName =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'APPROVE'
  | 'REJECT'
  | 'VIEW_SENSITIVE'
  | 'EXPORT'
  | 'LOGIN';

export interface AuditEntry {
  readonly entityType: string;
  readonly entityId: string;
  readonly action: AuditActionName;
  readonly changedFields?: ChangedFields | null;
}

/**
 * Writes audit rows.
 *
 * Takes the transaction, deliberately. An audit row that commits when the
 * mutation rolled back is a lie, and one that rolls back when the mutation
 * committed is a gap — so they share a transaction and no mutation can bypass
 * it (CLAUDE.md guardrail 8).
 *
 * Phase 5 moves enforcement into Prisma middleware so that forgetting to call
 * this becomes impossible rather than merely reviewable.
 */
export async function recordAudit(
  actor: AuditActor,
  entries: readonly AuditEntry[],
  tx?: Tx,
): Promise<void> {
  await insertAuditRows(
    entries.map((entry) => ({
      actorUserId: actor.userAccountId,
      actorAffiliationId: actor.affiliationId,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      changedFields: entry.changedFields ?? null,
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      requestId: actor.requestId ?? null,
    })),
    tx,
  );
}

/** Records that someone revealed a masked field. Each unmask is its own audited event. */
export async function recordUnmask(
  actor: AuditActor,
  entityType: string,
  entityId: string,
  fields: readonly string[],
  tx?: Tx,
): Promise<void> {
  if (fields.length === 0) return;
  await recordAudit(
    actor,
    [
      {
        entityType,
        entityId,
        action: 'VIEW_SENSITIVE',
        changedFields: Object.fromEntries(fields.map((field) => [field, { old: null, new: 'revealed' }])),
      },
    ],
    tx,
  );
}

export { diffFields, fieldsOnCreate, type ChangedFields, type DiffOptions };
