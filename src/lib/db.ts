/**
 * Prisma client singleton, safe for serverless.
 *
 * Two things this guards against:
 *   - Next.js hot reload creating a new client per module evaluation, which
 *     exhausts Neon's connection pool within a few edits.
 *   - Serverless invocations each opening their own pool. `DATABASE_URL` points
 *     at Neon's pgbouncer endpoint precisely so they do not.
 *
 * Migrations run against `DIRECT_URL` instead; see prisma/schema.prisma.
 *
 * This is the only module outside `infrastructure/` folders permitted to import
 * `@prisma/client`. ESLint enforces that.
 */
import { PrismaClient } from '@prisma/client';

import { getConfig } from '@/lib/config';

function createPrismaClient(): PrismaClient {
  const config = getConfig();

  // Batch work asks for the direct endpoint. Interactive transactions through
  // a transaction pooler each hold a pooled connection for their whole life,
  // so a script running dozens back to back starves itself.
  const url = config.DB_CONNECTION === 'direct' ? config.DIRECT_URL : config.DATABASE_URL;

  return new PrismaClient({
    datasources: { db: { url } },
    log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}

const globalForPrisma = globalThis as unknown as { __ssuPrisma?: PrismaClient };

export const db: PrismaClient = globalForPrisma.__ssuPrisma ?? createPrismaClient();

if (getConfig().NODE_ENV !== 'production') {
  globalForPrisma.__ssuPrisma = db;
}
