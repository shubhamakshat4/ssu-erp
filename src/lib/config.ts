/**
 * The only place in the application that reads `process.env` (CLAUDE.md guardrail 9).
 *
 * Everything else imports `config` from here. The ESLint rule
 * `no-restricted-syntax` enforces this — if you find yourself wanting
 * `process.env` somewhere else, add the key to the schema below instead.
 *
 * The schema is validated once, lazily, on first access. Validation failure is
 * fatal: a misconfigured deployment should refuse to start rather than fail
 * halfway through a leave calculation.
 */
import { z } from 'zod';

/** Drivers select an infrastructure implementation. Never branch on these outside `infrastructure/`. */
export const FILE_STORAGE_DRIVERS = ['postgres', 's3'] as const;
export const NOTIFICATION_DRIVERS = ['inapp', 'smtp'] as const;

const postgresUrl = z
  .string()
  .min(1)
  .regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// connection string');

const booleanish = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

/**
 * Which deployment this is — distinct from NODE_ENV, which only says whether
 * the bundle is optimised. The demo is served from a production *build* on
 * Netlify but is still a demo: it must list demo logins and it must never hold
 * real employee data. Gating that on NODE_ENV would break the demo.
 */
export const APP_ENVIRONMENTS = ['local', 'demo', 'production'] as const;

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_ENV: z.enum(APP_ENVIRONMENTS).default('local'),

    /** Neon pooler endpoint. Used by the application at runtime. */
    DATABASE_URL: postgresUrl,
    /** Neon direct endpoint. Used by `prisma migrate`. Both are required or migrations fail confusingly. */
    DIRECT_URL: postgresUrl,

    AUTH_SECRET: z.string().min(16, 'AUTH_SECRET must be at least 16 characters'),
    AUTH_URL: z.string().min(1),

    /**
     * Base64 of 32 random bytes, for AES-256-GCM field encryption.
     * Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
     * Rotating this makes every existing encrypted identifier unreadable.
     */
    ENCRYPTION_KEY: z
      .string()
      .min(1)
      .refine(
        (value) => Buffer.from(value, 'base64').length === 32,
        'ENCRYPTION_KEY must decode to exactly 32 bytes',
      ),

    APP_URL: z.string().min(1),
    /** Timestamps are stored UTC and displayed in this zone (CLAUDE.md §4). */
    DISPLAY_TIME_ZONE: z.string().min(1).default('Asia/Kolkata'),

    /**
     * Which Neon endpoint the application client uses.
     *
     * 'pooled' for the web app: many short requests, and pgbouncer is what
     * keeps a serverless runtime from exhausting Postgres.
     * 'direct' for batch work — seeders, jobs, verification scripts — which
     * run dozens of interactive transactions back to back. A transaction
     * pooler is the wrong shape for that and starves them of connections.
     */
    DB_CONNECTION: z.enum(['pooled', 'direct']).default('pooled'),

    /**
     * Set by Next.js, not by us. Read here rather than at the point of use
     * because guardrail 9 admits no exception: the edge runtime has no
     * database and no event bus, so startup work has to know which it is in.
     */
    NEXT_RUNTIME: z.enum(['nodejs', 'edge']).optional(),

    FILE_STORAGE_DRIVER: z.enum(FILE_STORAGE_DRIVERS).default('postgres'),
    NOTIFICATION_DRIVER: z.enum(NOTIFICATION_DRIVERS).default('inapp'),

    DEMO_ACCOUNT_PASSWORD: z.string().optional(),
    SHOW_DEMO_LOGINS: booleanish,
  })
  .superRefine((value, ctx) => {
    if (value.SHOW_DEMO_LOGINS && value.APP_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['SHOW_DEMO_LOGINS'],
        message: 'demo logins must never be listed on the login screen of a production deployment',
      });
    }
    if (value.SHOW_DEMO_LOGINS && !value.DEMO_ACCOUNT_PASSWORD) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEMO_ACCOUNT_PASSWORD'],
        message: 'required when SHOW_DEMO_LOGINS is true',
      });
    }
  });

export type Config = z.infer<typeof configSchema>;

/** Thrown at boot when the environment is not usable. Deliberately not an AppError — this is not a user-facing failure. */
export class ConfigurationError extends Error {
  constructor(issues: readonly string[]) {
    super(
      `Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}\n` +
        'See .env.example for the expected keys.',
    );
    this.name = 'ConfigurationError';
  }
}

function readEnvironment(): Config {
  if (typeof window !== 'undefined') {
    throw new ConfigurationError([
      'config was imported into browser code; it is server-only. ' +
        'Pass the values you need down from a server component instead.',
    ]);
  }

  // This file is the single sanctioned reader; eslint.config.js exempts it by path
  // rather than by an inline disable, so the exemption stays visible in one place.
  const parsed = configSchema.safeParse(process.env);

  if (!parsed.success) {
    throw new ConfigurationError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }

  return parsed.data;
}

let cached: Config | undefined;

/** Validated environment. Throws `ConfigurationError` on first access if the environment is unusable. */
export function getConfig(): Config {
  cached ??= readEnvironment();
  return cached;
}

/**
 * Discards the memoised configuration. Tests only — production code has no
 * reason to re-read the environment.
 */
export function resetConfigForTesting(): void {
  cached = undefined;
}

/** True only on a real production deployment. Not true for a production *build* of the demo. */
export const isProductionDeployment = (): boolean => getConfig().APP_ENV === 'production';
/** True where seeding, resetting and the demo guide are permitted. */
export const isDemoEnvironment = (): boolean => getConfig().APP_ENV !== 'production';
