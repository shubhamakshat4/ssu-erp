/**
 * platform/audit — Change capture and query
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Phase 1 provides the write path only, because guardrail 8 forbids a mutation
 * that bypasses audit logging and Phase 1 is where the first mutations appear.
 * Phase 5 adds querying, the entity timeline and the viewer screens.
 */
export {
  diffFields,
  fieldsOnCreate,
  recordAudit,
  recordUnmask,
  type AuditActionName,
  type AuditActor,
  type AuditEntry,
  type ChangedFields,
  type DiffOptions,
} from '@/modules/platform/audit/application/record-audit';
