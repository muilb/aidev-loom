import { defineConfig } from 'vitest/config';

// 03 §5: 100 % pass, coverage `kernel` và package dịch vụ ≥ 85 % dòng (ADR-013 §5).
export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx', 'scripts/**/*.test.ts', 'spikes/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '.claude/**', '**/e2e/**'],
    environment: 'node',
    testTimeout: 20_000,
    // Mặc định 1 giây quá ngắn cho lần chờ qua mạng, git khi máy chạy nhiều test cùng lúc. Chỉ làm chậm lúc đỏ.
    expect: { poll: { timeout: 10_000 } },
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'packages/*/*/src/**', 'apps/*/src/**', 'scripts/**/*.ts'],
      exclude: ['**/*.test.ts', '**/test/**'],
      reporter: ['text-summary', 'json-summary'],
      thresholds: {
        'packages/kernel/src/**': { lines: 85 },
        'packages/services/*/src/**': { lines: 85 },
      },
    },
  },
});
