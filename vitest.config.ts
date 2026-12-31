import { defineConfig } from 'vitest/config';

const TEST_ROOTS = ['packages/**', 'apps/**', 'scripts/**', 'spikes/**'];
/** Ca đo thời gian có trần chặt: `<tên>.perf.test.ts`. Ca chức năng để ở `<tên>.test.ts`. */
const PERF = '*.perf.test.{ts,tsx}';

/** CI chia bộ test cho hai job (`--shard`). Mỗi phần chỉ có một nửa số đo nên không xét ngưỡng; job `gates` gộp lại rồi mới xét. */
const ONE_SHARD = process.argv.some((a) => a.startsWith('--shard'));

// 03 §5: 100 % pass, coverage `kernel`, `guard`, `event-log` và package dịch vụ ≥ 85 % dòng (ADR-013 §5).
export default defineConfig({
  test: {
    // T-15-30: `perf` chạy sau khi `unit` xong hết, từng file một, để số đo không gồm lúc chờ CPU của test khác. Vitest tự chạy
    // cả hai khi không có `--project`; scripts/test/perf-project.test.ts giữ cho file perf không lọt khỏi CI.
    projects: [
      { extends: true, test: { name: 'unit', include: TEST_ROOTS.map((r) => `${r}/*.test.{ts,tsx}`), exclude: [`**/${PERF}`], sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: 'perf', include: TEST_ROOTS.map((r) => `${r}/${PERF}`), fileParallelism: false, maxWorkers: 1, sequence: { groupOrder: 1 } } },
    ],
    globalSetup: ['./scripts/test-temp.ts'],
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
      ...(ONE_SHARD ? {} : {
        thresholds: {
          'packages/kernel/src/**': { lines: 85 },
          'packages/guard/src/**': { lines: 85 },
          'packages/event-log/src/**': { lines: 85 },
          'packages/services/*/src/**': { lines: 85 },
        },
      }),
    },
  },
});
