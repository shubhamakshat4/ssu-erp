/**
 * Checks both Neon endpoints.
 *
 * `prisma migrate` only ever uses DIRECT_URL, so a wrong DATABASE_URL stays
 * invisible until the first real query. Neon also scales to zero, so the first
 * connection after an idle period pays a resume delay — worth knowing about
 * before a demo rather than during one.
 */
import { PrismaClient } from '@prisma/client';

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '(unparseable)';
  }
}

async function probe(label, url) {
  const db = new PrismaClient({ datasources: { db: { url } }, log: [] });
  const startedAt = Date.now();
  try {
    const [row] = await db.$queryRaw`SELECT current_setting('server_version') AS version`;
    console.log(`  ok   ${label.padEnd(8)} ${hostOf(url)}`);
    console.log(`       postgres ${row.version}, connected in ${Date.now() - startedAt}ms`);
    return true;
  } catch (error) {
    console.log(`  FAIL ${label.padEnd(8)} ${hostOf(url)}`);
    console.log(`       ${error.message.split('\n')[0]}`);
    return false;
  } finally {
    await db.$disconnect();
  }
}

const pooled = process.env.DATABASE_URL;
const direct = process.env.DIRECT_URL;

if (!pooled || !direct) {
  console.log('DATABASE_URL and DIRECT_URL must both be set. See .env.example.');
  process.exit(1);
}

const results = [await probe('pooled', pooled), await probe('direct', direct)];

if (results.every(Boolean)) {
  const db = new PrismaClient();
  try {
    const applied = await db.$queryRaw`
      SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY started_at
    `;
    console.log(`\nApplied migrations (${applied.length}):`);
    for (const row of applied) console.log(`  ${row.migration_name}`);
  } catch {
    console.log('\nNo _prisma_migrations table yet. Run `pnpm db:migrate`.');
  } finally {
    await db.$disconnect();
  }
} else {
  process.exitCode = 1;
}
