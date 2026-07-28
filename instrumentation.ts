/**
 * Next.js server startup.
 *
 * Registers the domain event subscriptions once per server process. Without
 * this an approval would be recorded by platform/approval and business/leave
 * would never hear about it — the application would sit at PENDING for ever
 * with no error anywhere to explain why.
 *
 * The edge runtime is skipped: it has no database and no event bus to register
 * against.
 */
export async function register(): Promise<void> {
  const { getConfig } = await import('@/lib/config');
  if (getConfig().NEXT_RUNTIME === 'edge') return;

  const { bootstrapSubscriptions } = await import('@/lib/bootstrap');
  bootstrapSubscriptions();
}
