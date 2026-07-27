/**
 * Transaction boundary shared across modules.
 *
 * A single use case usually has to touch more than one module's tables: create
 * a person, allocate a university id from masterdata, write an audit row. Those
 * must commit or fail together — an audit row for a person that was never
 * created is worse than no audit row.
 *
 * `Tx` is our own name for the transactional handle, so module `api/`
 * signatures never mention `@prisma/client`. Modules stay free to swap their
 * persistence later without changing the contracts other modules depend on.
 */
import type { Prisma } from '@prisma/client';

import { db } from '@/lib/db';
import { logger } from '@/lib/logger';
import { ERROR_CODES, err, isErr, type AppError, type Result } from '@/lib/result';

/** A transactional database handle. Opaque by intent — do not unwrap it outside `infrastructure/`. */
export type Tx = Prisma.TransactionClient;

/** Accepts either the ambient client or an open transaction, so repositories compose. */
export type DbHandle = Tx | typeof db;

export function handle(tx?: Tx): DbHandle {
  return tx ?? db;
}

/**
 * Runs `work` in a transaction.
 *
 * A `Result` failure rolls back: returning `{ ok: false }` from a use case is a
 * business rejection, and a rejected leave application must not leave half its
 * ledger entries behind. Thrown errors roll back and are mapped to an AppError
 * rather than escaping to the UI.
 */
/**
 * Prisma's defaults (2s to acquire, 5s to run) assume a database on the same
 * network. Neon is remote and scales to zero, so a use case doing half a dozen
 * round trips can exceed 5s on a cold connection and fail with a bewildering
 * "transaction not found".
 *
 * Raising these is not licence to do slow work inside a transaction: keep
 * hashing, encryption and anything else CPU-bound *outside* it, so the
 * connection is held only for the writes.
 */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

export async function withTransaction<T>(work: (tx: Tx) => Promise<Result<T>>): Promise<Result<T>> {
  const ROLLBACK = Symbol('rollback');

  try {
    return await db.$transaction(async (tx) => {
      const result = await work(tx);
      if (isErr(result)) {
        // Prisma rolls back only on rejection, so a business failure has to
        // throw. The sentinel carries the result back out untouched.
        throw Object.assign(new Error('rollback'), { [ROLLBACK]: result });
      }
      return result;
    }, TRANSACTION_OPTIONS);
  } catch (error) {
    if (typeof error === 'object' && error !== null && ROLLBACK in error) {
      return (error as Record<symbol, Result<T>>)[ROLLBACK] as Result<T>;
    }
    return err(toAppError(error).code, toAppError(error).message, toAppError(error).details);
  }
}

/** Postgres and Prisma failure codes worth translating into something a user can act on. */
const CONSTRAINT_MESSAGES: Record<string, AppError> = {
  affiliation_assignment_no_overlap: {
    code: ERROR_CODES.PERIOD_OVERLAP,
    message: 'This assignment overlaps an existing assignment of the same type. Close the previous one first.',
  },
  employment_status_history_no_overlap: {
    code: ERROR_CODES.PERIOD_OVERLAP,
    message: 'This employment status period overlaps an existing one.',
  },
  person_address_no_overlap: {
    code: ERROR_CODES.PERIOD_OVERLAP,
    message: 'This address period overlaps an existing address of the same type.',
  },
  affiliation_one_primary_per_person: {
    code: ERROR_CODES.RULE_VIOLATION,
    message: 'A person may hold only one primary affiliation at a time.',
  },
};

function constraintNameFrom(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
  return Object.keys(CONSTRAINT_MESSAGES).find((name) => message.includes(name));
}

/**
 * Turns an unexpected throw into the standard error shape.
 *
 * Database constraint names are translated where we have a better sentence for
 * them; anything else becomes INTERNAL_ERROR with the detail logged rather than
 * returned, because raw Postgres text in the UI helps nobody and leaks schema.
 */
export function toAppError(error: unknown): AppError {
  const constraint = constraintNameFrom(error);
  if (constraint !== undefined) {
    const mapped = CONSTRAINT_MESSAGES[constraint];
    if (mapped !== undefined) return mapped;
  }

  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code: unknown }).code);
    if (code === 'P2002') {
      return { code: ERROR_CODES.ALREADY_EXISTS, message: 'A record with that unique value already exists.' };
    }
    if (code === 'P2025') {
      return { code: ERROR_CODES.NOT_FOUND, message: 'The record was not found.' };
    }
    if (code === 'P2003') {
      return {
        code: ERROR_CODES.RULE_VIOLATION,
        message: 'That record is referenced elsewhere and cannot be changed.',
      };
    }
  }

  logger.error('unmapped error escaped a use case', {
    reason: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });

  return { code: ERROR_CODES.INTERNAL_ERROR, message: 'Something went wrong. The failure has been logged.' };
}
