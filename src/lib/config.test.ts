import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConfigurationError, getConfig, resetConfigForTesting } from '@/lib/config';

const ORIGINAL = { ...process.env };

afterEach(() => {
  vi.unstubAllEnvs();
  process.env = { ...ORIGINAL };
  resetConfigForTesting();
});

describe('getConfig', () => {
  it('parses the test environment supplied by tests/setup.ts', () => {
    const config = getConfig();
    expect(config.NODE_ENV).toBe('test');
    expect(config.DISPLAY_TIME_ZONE).toBe('Asia/Kolkata');
    expect(config.FILE_STORAGE_DRIVER).toBe('postgres');
  });

  it('memoises, so the environment is read once', () => {
    expect(getConfig()).toBe(getConfig());
  });

  it('rejects a DATABASE_URL that is not a postgres connection string', () => {
    process.env['DATABASE_URL'] = 'mysql://user:pass@localhost:3306/erp';
    resetConfigForTesting();
    expect(() => getConfig()).toThrow(ConfigurationError);
  });

  it('rejects a missing DIRECT_URL — Neon migrations fail confusingly without it', () => {
    delete process.env['DIRECT_URL'];
    resetConfigForTesting();
    expect(() => getConfig()).toThrow(/DIRECT_URL/);
  });

  it('rejects a short AUTH_SECRET', () => {
    process.env['AUTH_SECRET'] = 'short';
    resetConfigForTesting();
    expect(() => getConfig()).toThrow(/AUTH_SECRET/);
  });

  it('refuses to list demo logins on a production deployment', () => {
    process.env['APP_ENV'] = 'production';
    process.env['SHOW_DEMO_LOGINS'] = 'true';
    process.env['DEMO_ACCOUNT_PASSWORD'] = 'ssu-demo-2026';
    resetConfigForTesting();
    expect(() => getConfig()).toThrow(/SHOW_DEMO_LOGINS/);
  });

  it('still permits demo logins in a production build of the demo deployment', () => {
    // `next build` sets NODE_ENV=production even for the Netlify demo, so the
    // guard must key off APP_ENV or it would break the demo it exists to protect.
    vi.stubEnv('NODE_ENV', 'production');
    process.env['APP_ENV'] = 'demo';
    process.env['SHOW_DEMO_LOGINS'] = 'true';
    process.env['DEMO_ACCOUNT_PASSWORD'] = 'ssu-demo-2026';
    resetConfigForTesting();
    expect(getConfig().SHOW_DEMO_LOGINS).toBe(true);
  });

  it('requires a demo password when demo logins are shown', () => {
    process.env['SHOW_DEMO_LOGINS'] = 'true';
    delete process.env['DEMO_ACCOUNT_PASSWORD'];
    resetConfigForTesting();
    expect(() => getConfig()).toThrow(/DEMO_ACCOUNT_PASSWORD/);
  });

  it('rejects an unknown file storage driver rather than silently falling back', () => {
    process.env['FILE_STORAGE_DRIVER'] = 'dropbox';
    resetConfigForTesting();
    expect(() => getConfig()).toThrow(/FILE_STORAGE_DRIVER/);
  });
});
