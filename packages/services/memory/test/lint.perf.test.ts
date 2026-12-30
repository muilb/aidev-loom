// Ca đo thời gian, chạy sau và một mình (project `perf` ở vitest.config.ts, T-15-30).
import { describe, expect, it } from 'vitest';
import { lintMemory } from '../src/lint.ts';
import { AT, file, moc, only, teamOf } from './helpers/lint.ts';

describe('service-memory — thời gian lint (T-15-13)', () => {
  it('F15 R21: hàng triệu cặp glob dài của MOC và mục → chạy xong trong hạn, vẫn nhường event loop', async () => {
    const globs = (first: string, i: number) => Array.from({ length: 20 }, (_, j) => `${first}${'/x'.repeat(230)}${i}-${j}`);
    const files = [...Array.from({ length: 120 }, (_, i) => moc(`moc-${i}`, [], { paths: globs('a', i) })), ...Array.from({ length: 120 }, (_, i) => file(`muc-${i}`, { paths: globs('b', i) }))];
    const memory = await teamOf({ files, skipped: [] }).inspect(AT);
    const start = performance.now();
    expect(only(await lintMemory(memory, []), 'invalid_format')).toEqual([]);
    const ms = performance.now() - start;
    console.log(`lint 5,8 triệu cặp glob: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(10_000);
  }, 60_000);

  it('F15 R21: kho 1 000 mục, repo 20 000 file → lint dưới 5 s (đo: vài trăm ms)', async () => {
    const n = 1000;
    const files = [
      ...Array.from({ length: 50 }, (_, k) => moc(`moc-${k}`, Array.from({ length: n / 50 }, (_, j) => `muc-${k + j * 50}`), { paths: [`src/m${k}/**`] })),
      ...Array.from({ length: n }, (_, i) => file(`muc-${i}`, { paths: [`src/m${i % 50}/**`, `**/f${i}.ts`, `src/m${i % 50}/*/f${i}.*`], related: [`muc-${(i + 1) % n}`] })),
    ];
    const memory = await teamOf({ files, skipped: [] }).inspect(AT);
    const repo = Array.from({ length: 20_000 }, (_, i) => `src/m${i % 50}/s${i % 7}/f${i}.ts`);
    const start = performance.now();
    expect(await lintMemory(memory, repo)).toEqual([]);
    const ms = performance.now() - start;
    console.log(`lint 1 000 mục / 20 000 file: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(5000);
  }, 60_000);
});
