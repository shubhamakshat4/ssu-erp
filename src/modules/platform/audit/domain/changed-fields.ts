/**
 * Computes the `{ field: { old, new } }` payload an audit row carries.
 *
 * Pure. Two properties matter more than they look:
 *   - Only fields that actually changed appear. An audit log where every update
 *     lists all forty columns is one nobody reads.
 *   - Sensitive values are never written into the audit row. Recording that
 *     Aadhaar changed is the point; recording what it changed to would make the
 *     audit log a second, unmasked copy of the data it exists to protect.
 */

export type FieldChange = { readonly old: unknown; readonly new: unknown };
export type ChangedFields = Record<string, FieldChange>;

const REDACTED = '[redacted]';

function normalise(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined) return null;
  return value;
}

function sameValue(a: unknown, b: unknown): boolean {
  const left = normalise(a);
  const right = normalise(b);
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (typeof left === 'object' && typeof right === 'object') {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return false;
}

export interface DiffOptions {
  /** Fields whose values must never appear in the audit log, only the fact of the change. */
  readonly sensitiveFields?: readonly string[];
  /** Fields to skip entirely. `updated_at` changing on every write is noise. */
  readonly ignoreFields?: readonly string[];
}

const ALWAYS_IGNORED = ['createdAt', 'updatedAt', 'createdBy', 'updatedBy'];

export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  options: DiffOptions = {},
): ChangedFields {
  const sensitive = new Set(options.sensitiveFields ?? []);
  const ignored = new Set([...ALWAYS_IGNORED, ...(options.ignoreFields ?? [])]);
  const changes: ChangedFields = {};

  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (ignored.has(field)) continue;
    if (sameValue(before[field], after[field])) continue;

    changes[field] = sensitive.has(field)
      ? { old: before[field] === null || before[field] === undefined ? null : REDACTED, new: REDACTED }
      : { old: normalise(before[field]), new: normalise(after[field]) };
  }

  return changes;
}

/** The payload for a creation: every non-null field, as a change from nothing. */
export function fieldsOnCreate(
  entity: Record<string, unknown>,
  options: DiffOptions = {},
): ChangedFields {
  return diffFields({}, entity, options);
}
