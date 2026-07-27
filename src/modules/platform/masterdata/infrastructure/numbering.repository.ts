import { handle, type Tx } from '@/lib/unit-of-work';
import type { NumberFormat } from '@/modules/platform/masterdata/domain/numbering';

export interface AllocatedNumber extends NumberFormat {
  readonly value: number;
}

/**
 * Reserves the next value for a scheme.
 *
 * A single atomic `UPDATE ... RETURNING`, not a read-then-write. Two people
 * created in the same second must not receive the same university id, and the
 * repository is the only place that can guarantee it.
 *
 * Returns null when the scheme does not exist or is inactive; the caller turns
 * that into CONFIGURATION_MISSING rather than inventing a number.
 */
export async function allocateNext(code: string, tx?: Tx): Promise<AllocatedNumber | null> {
  const rows = await handle(tx).$queryRaw<
    { next_value: number; prefix: string | null; suffix: string | null; padding: number }[]
  >`
    UPDATE "numbering_scheme"
       SET "next_value" = "next_value" + 1,
           "updated_at" = now()
     WHERE "code" = ${code}
       AND "status" = 'ACTIVE'
       AND "deleted_at" IS NULL
    RETURNING "next_value" - 1 AS next_value, "prefix", "suffix", "padding"
  `;

  const row = rows[0];
  if (row === undefined) return null;

  return { value: Number(row.next_value), prefix: row.prefix, suffix: row.suffix, padding: Number(row.padding) };
}

export async function findScheme(code: string, tx?: Tx) {
  return handle(tx).numberingScheme.findFirst({ where: { code, deletedAt: null } });
}

export async function listSchemes(tx?: Tx) {
  return handle(tx).numberingScheme.findMany({
    where: { deletedAt: null },
    orderBy: { code: 'asc' },
  });
}
