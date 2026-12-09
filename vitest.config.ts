import { defineConfig } from 'vitest/config';

// 03 §5: 100 % pass, coverage `kernel` ≥ 85 % dòng.
export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx', 'scripts/**/*.test.ts', 'spikes/**/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '.claude/**', '**/e2e/**'],
    environment: 'node',
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'packages/*/*/src/**', 'apps/*/src/**', 'scripts/**/*.ts'],
      exclude: ['**/*.test.ts', '**/test/**'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: {
        'packages/kernel/src/**': { lines: 85 },
      },
    },
  },
});
