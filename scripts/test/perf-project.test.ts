// T-15-30: ca đo thời gian (`*.perf.test.ts`) chạy sau, một mình, và luôn được CI chạy. Hỏi thẳng Vitest file nào thuộc project nào,
// không đọc lại mẫu tên file trong vitest.config.ts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVitest } from 'vitest/node';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { gitTrackedFiles } from '../lib/files.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (f: string): string => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PERF = /\.perf\.test\.[cm]?[jt]sx?$/;

describe('project `perf` của Vitest (T-15-30)', () => {
  it('mọi file `*.perf.test.*` trong repo thuộc đúng project `perf`, file khác thuộc `unit`, không file nào chạy hai lần', () => {
    const vitest = path.join(ROOT, 'node_modules/vitest/vitest.mjs');
    const out = execFileSync(process.execPath, [vitest, 'list', '--filesOnly', '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const listed = (JSON.parse(out.slice(out.indexOf('['))) as { file: string; projectName: string }[])
      .map((x) => ({ file: path.relative(ROOT, x.file).replaceAll('\\', '/'), project: x.projectName }));
    expect(new Set(listed.map((x) => x.file)).size).toBe(listed.length);
    const perf = listed.filter((x) => x.project === 'perf').map((x) => x.file).sort();
    expect(perf).toEqual(gitTrackedFiles(ROOT).filter((f) => PERF.test(f) && fs.existsSync(path.join(ROOT, f))).sort());
    expect(perf).toContain('packages/engine-host/test/memory-index.perf.test.ts');
    expect(listed.filter((x) => x.project !== 'perf').every((x) => x.project === 'unit' && !PERF.test(x.file))).toBe(true);
  }, 120_000);

  it('`perf` chạy sau `unit`, một worker, từng file một', async () => {
    const v = await createVitest('test', { root: ROOT, watch: false });
    try {
      const of = (name: string) => v.projects.find((p) => p.name === name)?.config;
      expect(v.projects.map((p) => p.name).sort()).toEqual(['perf', 'unit']);
      expect(of('perf')).toMatchObject({ fileParallelism: false, maxWorkers: 1 });
      expect(of('perf')?.sequence.groupOrder).toBeGreaterThan(of('unit')?.sequence.groupOrder ?? Infinity);
    } finally {
      await v.close();
    }
  }, 120_000);

  it('`pnpm test`, `pnpm test:coverage` và job `gates-test` của CI chạy cả bộ: không lọc project, không lọc file', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(scripts['test']).toBe('vitest run');
    expect(scripts['test:coverage']).toBe('vitest run --coverage');
    const ci = parse(read('.github/workflows/ci.yml')) as { jobs: Record<string, { steps: { run?: string; if?: string; 'continue-on-error'?: unknown }[] }> };
    const steps = ci.jobs['gates-test']?.steps.filter((s) => s.run?.startsWith('pnpm test:coverage --shard=')) ?? [];
    expect(steps).toHaveLength(1);
    expect(steps[0]).not.toHaveProperty('if');
    expect(steps[0]).not.toHaveProperty('continue-on-error');
  });
});
