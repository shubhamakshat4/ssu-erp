/**
 * The single sensitive-field serialiser (CLAUDE.md §4).
 *
 * Masking happens here and nowhere else. Not in a component, not in a
 * repository, not "just this once" in a report. One serialiser is the only way
 * to be sure that a field added in Release 4 is masked on every screen that
 * already exists.
 *
 * Sensitive per CLAUDE.md: Aadhaar, PAN, bank account, IFSC, passport, date of
 * birth, compensation, medical certificates, POSH data.
 *
 * Unmasking requires an explicit permission and is itself an audited event.
 * This module does not check permissions and does not write audit rows — it
 * takes the decision as an input. The caller resolves `can(...)` and records
 * the unmask; see `UnmaskContext`.
 */

export const SENSITIVE_KINDS = [
  'AADHAAR',
  'PAN',
  'PASSPORT',
  'BANK_ACCOUNT',
  'IFSC',
  'PF_UAN',
  'DATE_OF_BIRTH',
  'MONEY',
  'MEDICAL',
  'POSH',
] as const;

export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

/** Placeholder for values that are never partially revealed. */
export const REDACTED = '••••••••';

function keepLast(value: string, visible: number): string {
  const compact = value.replace(/\s+/g, '');
  if (compact.length <= visible) return REDACTED;
  return `${'•'.repeat(compact.length - visible)}${compact.slice(-visible)}`;
}

function keepFirst(value: string, visible: number): string {
  const compact = value.replace(/\s+/g, '');
  if (compact.length <= visible) return REDACTED;
  return `${compact.slice(0, visible)}${'•'.repeat(compact.length - visible)}`;
}

/**
 * How each kind reads when masked.
 *
 * Partial reveals exist so HR can confirm they are looking at the right record
 * without seeing the whole identifier. Anything genuinely confidential —
 * compensation, medical, POSH — reveals nothing at all.
 */
const STRATEGIES: Record<SensitiveKind, (value: string) => string> = {
  AADHAAR: (value) => keepLast(value, 4),
  PAN: (value) => keepLast(value, 4),
  PASSPORT: (value) => keepLast(value, 3),
  BANK_ACCOUNT: (value) => keepLast(value, 4),
  IFSC: (value) => keepFirst(value, 4),
  PF_UAN: (value) => keepLast(value, 4),
  DATE_OF_BIRTH: (value) => (value.length >= 4 ? `••••-••-•• (${value.slice(0, 4)})` : REDACTED),
  MONEY: () => REDACTED,
  MEDICAL: () => REDACTED,
  POSH: () => REDACTED,
};

/** A field marked sensitive, and the permission that unmasks it. */
export interface SensitiveFieldSpec {
  readonly kind: SensitiveKind;
  /** Permission code of the form `<module>.<resource>.unmask`. */
  readonly unmaskPermission: string;
}

/** Maps field names of an entity to their sensitivity. Fields absent from the map are not sensitive. */
export type SensitivitySpec<T> = Partial<Record<keyof T & string, SensitiveFieldSpec>>;

/**
 * The caller's resolved unmask decision.
 *
 * `grantedPermissions` holds permission codes the caller actually holds, already
 * checked by the access module. `onUnmask` is invoked once per field revealed so
 * the caller can write the audit row CLAUDE.md requires.
 */
export interface UnmaskContext {
  /** Accepts an array or a Set; the access module may hand over either. */
  readonly grantedPermissions: Iterable<string>;
  readonly onUnmask?: (field: string, kind: SensitiveKind) => void;
}

/** Masks one value. Null and empty stay null and empty — absence is not sensitive. */
export function maskValue(kind: SensitiveKind, value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  return STRATEGIES[kind](value);
}

/**
 * Serialises an entity, masking every field its spec marks sensitive unless the
 * caller holds that field's unmask permission.
 *
 * Masked by default: omitting a field from the spec leaves it untouched, but
 * omitting the *context* masks everything. The failure mode is over-masking,
 * which is a bug report; the alternative is a data breach.
 */
export function maskEntity<T extends Record<string, unknown>>(
  entity: T,
  spec: SensitivitySpec<T>,
  context?: UnmaskContext,
): T {
  const output: Record<string, unknown> = { ...entity };
  const granted = new Set(context?.grantedPermissions ?? []);

  for (const [field, fieldSpec] of Object.entries(spec) as [string, SensitiveFieldSpec | undefined][]) {
    if (fieldSpec === undefined) continue;

    const raw = output[field];
    if (raw === null || raw === undefined) continue;

    if (granted.has(fieldSpec.unmaskPermission)) {
      context?.onUnmask?.(field, fieldSpec.kind);
      continue;
    }

    output[field] = maskValue(
      fieldSpec.kind,
      raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw),
    );
  }

  return output as T;
}

/** Convenience for list responses. */
export function maskEntities<T extends Record<string, unknown>>(
  entities: readonly T[],
  spec: SensitivitySpec<T>,
  context?: UnmaskContext,
): readonly T[] {
  return entities.map((entity) => maskEntity(entity, spec, context));
}
