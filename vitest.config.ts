import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // Resolves the `@/*` alias from tsconfig.json.
  resolve: { tsconfigPaths: true },
  test: {
    // Domain rules are pure functions, so node is the default. A component test
    // opts into the browser environment with `// @vitest-environment jsdom`.
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/setup.ts'],
    // Leave rules require exhaustive tests (CLAUDE.md §3). Surface gaps early.
    coverage: {
      provider: 'v8',
      include: ['src/lib/**', 'src/modules/*/*/domain/**'],
      reporter: ['text', 'html'],
    },
  },
});
