import { ERROR_CODES, err, ok, type Result } from '@/lib/result';
import type { Tx } from '@/lib/unit-of-work';
import { formatNumber, type NumberingSchemeCode } from '@/modules/platform/masterdata/domain/numbering';
import { allocateNext, listSchemes } from '@/modules/platform/masterdata/infrastructure/numbering.repository';

/**
 * Allocates the next user-visible identifier for a scheme.
 *
 * Takes the caller's transaction so the number and the record it belongs to
 * commit together. Note that a rolled-back transaction still burns the number:
 * gaps in a sequence are correct and expected, whereas reusing one is not.
 */
export async function allocateNumber(code: NumberingSchemeCode, tx?: Tx): Promise<Result<string>> {
  const allocated = await allocateNext(code, tx);

  if (allocated === null) {
    return err(
      ERROR_CODES.CONFIGURATION_MISSING,
      `No active numbering scheme is configured for ${code}. Add one before creating records that need it.`,
    );
  }

  return ok(formatNumber(allocated, allocated.value));
}

export async function getNumberingSchemes(tx?: Tx) {
  return listSchemes(tx);
}
