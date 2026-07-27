/**
 * Whether an approver is available to act.
 *
 * ASM-14 escalates past an approver who is on approved leave and has nominated
 * nobody. Knowing who is on leave is the *leave* module's business, and
 * platform must never depend on a business module (CLAUDE.md §2.3 rule 4) — so
 * this is a port. Business/leave registers an implementation at startup through
 * the composition root; until it does, the default answers "everyone is
 * available", which makes ASM-14 inert rather than wrong.
 *
 * The default is deliberately permissive. Guessing that somebody is away would
 * route requests past an approver who is sitting at their desk, which is a
 * harder failure to notice than an escalation that did not happen.
 */

export interface AvailabilityProvider {
  /**
   * Of the affiliations given, which are away on `date`.
   *
   * Returns the *unavailable* subset rather than a per-person answer, so one
   * call covers a whole routing decision.
   */
  unavailableOn(affiliationIds: readonly string[], date: Date): Promise<ReadonlySet<string>>;
}

const everyoneAvailable: AvailabilityProvider = {
  async unavailableOn() {
    return new Set<string>();
  },
};

let provider: AvailabilityProvider = everyoneAvailable;

/**
 * Registers who answers the availability question.
 *
 * Called once, from the composition root. Phase 10 supplies the leave-aware
 * implementation; nothing in this module knows what it is.
 */
export function setAvailabilityProvider(next: AvailabilityProvider): void {
  provider = next;
}

export function resetAvailabilityProvider(): void {
  provider = everyoneAvailable;
}

export async function unavailableOn(
  affiliationIds: readonly string[],
  date: Date,
): Promise<ReadonlySet<string>> {
  if (affiliationIds.length === 0) return new Set();
  try {
    return await provider.unavailableOn(affiliationIds, date);
  } catch {
    // A broken provider must not stop routing. Treating everyone as available
    // sends the request to the person the policy names, which is the right
    // failure: visible, and correctable by the approver delegating.
    return new Set();
  }
}

/** True while nothing has registered a real provider. Surfaced on the simulator. */
export function isAvailabilityProviderRegistered(): boolean {
  return provider !== everyoneAvailable;
}
