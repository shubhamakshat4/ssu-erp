/**
 * Waits for the database to answer before a verification script starts.
 *
 * Neon scales a project's compute to zero when idle. The first connection after
 * that wakes it, but the wake takes longer than Prisma's connect timeout, so a
 * cold script fails with "Can't reach database server" — which reads like a
 * broken build rather than a sleeping database. A few retries with a short
 * pause turns that into a two-second delay.
 *
 * Verification scripts only. The application never calls this: a request that
 * arrives cold should surface the latency, not hide it behind a retry loop.
 */
import { db } from '../src/lib/db';

const ATTEMPTS = 10;
/** Backs off to eight seconds; about three quarters of a minute in total. */
const pauseFor = (attempt: number): number => Math.min(1_000 * 2 ** attempt, 8_000);

export async function wakeDatabase(): Promise<void> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      await db.$queryRaw`SELECT 1`;
      if (attempt > 1) console.log(`    …awake after ${String(attempt)} attempts`);
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      if (attempt === 1) console.log('    …waking the database');
      await new Promise((resolve) => setTimeout(resolve, pauseFor(attempt)));
    }
  }
}
