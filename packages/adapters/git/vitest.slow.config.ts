import { defineConfig } from 'vitest/config';

// Test chậm của S6 (LFS, song song INV-19) — không nằm trong `pnpm test` (mục tiêu < 60 s).
// Chạy: pnpm --filter @aidev/adapter-git test:slow
export default defineConfig({
  test: {
    include: ['test/slow/**/*.slow.ts'],
    environment: 'node',
    testTimeout: 120_000,
  },
});
