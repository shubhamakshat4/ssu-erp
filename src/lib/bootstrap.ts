/**
 * The composition root for domain event subscriptions.
 *
 * Modules publish and subscribe without knowing each other, which is the point
 * — but somebody has to introduce them, and it cannot be either of the two or
 * the independence would be a fiction. `src/lib/session.ts` already plays this
 * role for the Actor; this is the same idea for the event bus.
 *
 * Idempotent, and called from every entry point: the Next.js server through
 * `instrumentation.ts`, and each verification script directly. A subscription
 * registered twice would apply an approval's ledger consequence twice.
 */
import { registerLeaveSubscriptions } from '@/modules/business/leave/api';

let done = false;

export function bootstrapSubscriptions(): void {
  if (done) return;
  done = true;
  registerLeaveSubscriptions();
}
