// E2E Playwright `_electron` trên bản ĐÓNG GÓI E2E (ADR-008, spike S8). Không cần `playwright install`.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 90_000,
  // Ảnh chuẩn AC-16-10 (phase1-exit.e2e.ts): tên file không gắn hệ điều hành / tên dự án — chỉ sinh trên
  // windows-latest (e2e/README.md). Ngưỡng: mỗi điểm ảnh lệch màu ≤ 0.2 (YIQ, bỏ qua khác biệt antialias / ClearType)
  // và tổng điểm ảnh khác ≤ 0.1 % khung 1280×800 (~1 000 px, nhỏ hơn một nhãn bị cắt / xuống dòng).
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
  expect: { timeout: 15_000, toHaveScreenshot: { threshold: 0.2, maxDiffPixelRatio: 0.001 } },
  retries: process.env['CI'] ? 1 : 0,
  workers: 1,
  outputDir: 'test-results',
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
