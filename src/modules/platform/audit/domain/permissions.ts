/**
 * The permission codes this module owns.
 *
 * Declared here rather than in platform/access so that audit does not have to
 * import access to check them. Access depends on audit — every login and every
 * account change writes an audit row — so the reverse edge would close a cycle.
 * `platform/access`'s registry imports these, keeping one source of truth.
 */
export const AUDIT_PERMISSIONS = {
  /**
   * Reading the audit log is itself privileged: it records who looked at whose
   * Aadhaar, so it needs its own permission rather than riding on whatever
   * permission covers the underlying record.
   */
  LOG_READ: 'audit.log.read',
} as const;

export type AuditPermissionCode = (typeof AUDIT_PERMISSIONS)[keyof typeof AUDIT_PERMISSIONS];

/**
 * Who is reading, as far as audit is concerned.
 *
 * Deliberately not platform/access's Actor, for the same reason as `AuditActor`.
 * Structural typing means a real Actor satisfies this unchanged.
 */
export interface AuditReader {
  readonly permissions: ReadonlySet<string>;
}

export function canReadAuditLog(reader: AuditReader): boolean {
  return reader.permissions.has(AUDIT_PERMISSIONS.LOG_READ);
}
