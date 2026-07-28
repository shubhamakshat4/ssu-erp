/**
 * Rule 17 — the departmental presence check.
 *
 * Policy 3.4(f) asks that a department not empty out over the summer. The
 * important word in the PRD is *warning*: approving a request that drops
 * teaching presence below the configured share returns a warning, not a block.
 * A head of department who needs to let a fourth person go is allowed to; they
 * are simply told what it costs.
 *
 * The threshold is a column on the leave type, not a number here. A literal
 * half in this file is the kind of thing guardrail 7 exists to stop.
 *
 * Pure. No I/O, no Prisma, no React (CLAUDE.md §6).
 */

export interface QuotaInput {
  /** Teaching staff attached to the department, however briefly. */
  readonly teachingHeadcount: number;
  /** Of those, how many are already on approved leave across the window. */
  readonly alreadyAway: number;
  /** How many this application would add. Usually one. */
  readonly wouldAdd: number;
}

export interface QuotaResult {
  readonly headcount: number;
  readonly presentAfter: number;
  /** Present as a share of headcount, 0 to 1. */
  readonly presenceRatio: number;
  readonly threshold: number | null;
  readonly belowThreshold: boolean;
  /** Never a blocking problem — the PRD is explicit that this is advisory. */
  readonly warning: string | null;
}

export function checkVacationQuota(input: QuotaInput, threshold: number | null): QuotaResult {
  const headcount = Math.max(input.teachingHeadcount, 0);
  const away = Math.max(input.alreadyAway + input.wouldAdd, 0);
  const present = Math.max(headcount - away, 0);
  const ratio = headcount === 0 ? 1 : present / headcount;

  if (threshold === null) {
    return {
      headcount,
      presentAfter: present,
      presenceRatio: ratio,
      threshold: null,
      belowThreshold: false,
      warning: null,
    };
  }

  const below = ratio < threshold;
  return {
    headcount,
    presentAfter: present,
    presenceRatio: ratio,
    threshold,
    belowThreshold: below,
    warning: below
      ? `Approving this leaves ${String(present)} of ${String(headcount)} teaching staff in the department — below the ${String(Math.round(threshold * 100))}% the policy asks for. You may still approve it.`
      : null,
  };
}
