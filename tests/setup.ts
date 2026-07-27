/**
 * Vitest global setup.
 *
 * Supplies a valid environment so `src/lib/config.ts` validates under test
 * without a real database. Tests that exercise configuration failure paths
 * override these and call `resetConfigForTesting()`.
 *
 * Nothing here connects to a database. Domain rules are pure by design; a test
 * that needs Prisma is a sign the logic is in the wrong layer.
 */
const TEST_ENVIRONMENT: Record<string, string> = {
  NODE_ENV: 'test',
  APP_ENV: 'local',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/ssu_erp_test?sslmode=disable',
  DIRECT_URL: 'postgresql://test:test@localhost:5432/ssu_erp_test?sslmode=disable',
  AUTH_SECRET: 'test-secret-value-not-used-anywhere-real',
  // 32 zero bytes. Fixed so encryption tests are deterministic; never a real key.
  ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  AUTH_URL: 'http://localhost:3000',
  APP_URL: 'http://localhost:3000',
  DISPLAY_TIME_ZONE: 'Asia/Kolkata',
  FILE_STORAGE_DRIVER: 'postgres',
  NOTIFICATION_DRIVER: 'inapp',
  SHOW_DEMO_LOGINS: 'false',
};

for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
  process.env[key] ??= value;
}
