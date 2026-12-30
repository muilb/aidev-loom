// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import { describe, expect, it } from 'vitest';
import { templatePaths } from '../src/index.ts';

describe('template — thời gian đọc (02 §3.5)', () => {
  it('chuỗi xấu (`{{` + 64 000 dấu cách, không đóng) chạy tuyến tính', () => {
    const t0 = Date.now();
    expect(templatePaths(`{{${' '.repeat(64_000)}`)).toEqual({ paths: [], bad: [] });
    expect(templatePaths(`{{${' '.repeat(64_000)}x`).paths).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(200);
  });
});
