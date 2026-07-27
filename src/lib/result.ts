/**
 * The single return shape for every server action, use case and exported
 * service method (CLAUDE.md §5).
 *
 * Two rules that matter more than they look:
 *   - Never throw a raw error to the UI.
 *   - Never return a success shape that contains an error.
 */

/** Stable error codes. Never renamed or repurposed — the UI and logs key off them. */
export const ERROR_CODES = {
  // Input
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  ALREADY_EXISTS: 'ALREADY_EXISTS',

  // Authorisation
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  OUT_OF_SCOPE: 'OUT_OF_SCOPE',
  UNMASK_NOT_PERMITTED: 'UNMASK_NOT_PERMITTED',

  // Effective dating and temporal integrity
  PERIOD_OVERLAP: 'PERIOD_OVERLAP',
  PERIOD_INVALID: 'PERIOD_INVALID',
  NO_EFFECTIVE_RECORD: 'NO_EFFECTIVE_RECORD',

  // Domain state
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  RULE_VIOLATION: 'RULE_VIOLATION',
  CONFIGURATION_MISSING: 'CONFIGURATION_MISSING',

  // Infrastructure
  CONCURRENCY_CONFLICT: 'CONCURRENCY_CONFLICT',
  DEPENDENCY_UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** One field-level or clause-level detail behind an error. */
export interface AppErrorDetail {
  /** Dotted path to the offending input field, where the error is about input. */
  readonly field?: string;
  /** Message in plain language. Screens show this to users, so write it for a person. */
  readonly message: string;
  /**
   * The policy clause this detail enforces, e.g. `Policy 3.4(a)` or `ASM-08`.
   * Present on rule violations so HR can trace a rejection to its source.
   */
  readonly clause?: string;
}

export interface AppError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly details?: readonly AppErrorDetail[];
}

export interface Ok<T> {
  readonly ok: true;
  readonly data: T;
}

export interface Err {
  readonly ok: false;
  readonly error: AppError;
}

export type Result<T> = Ok<T> | Err;

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function err<T = never>(
  code: ErrorCode,
  message: string,
  details?: readonly AppErrorDetail[],
): Result<T> {
  return { ok: false, error: details === undefined ? { code, message } : { code, message, details } };
}

// The predicate types must be the union members exactly, or narrowing the
// negative branch silently stops working and every `result.data` after an
// `if (isErr(result)) return result` fails to compile for a confusing reason.
export function isOk<T>(result: Result<T>): result is Ok<T> {
  return result.ok;
}

export function isErr<T>(result: Result<T>): result is Err {
  return !result.ok;
}

/**
 * Unwraps a result or throws. For use in tests, seeders and job bodies where a
 * failure genuinely is exceptional. Never call this in a request path.
 */
export function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.data;
  throw new Error(`${result.error.code}: ${result.error.message}`);
}

// ---------------------------------------------------------------------------
// Pagination (CLAUDE.md §5)
// ---------------------------------------------------------------------------

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 200;

export interface PageMeta {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface Paginated<T> {
  readonly data: readonly T[];
  readonly meta: PageMeta;
}

export function paginated<T>(data: readonly T[], meta: PageMeta): Paginated<T> {
  return { data, meta };
}
