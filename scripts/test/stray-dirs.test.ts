// T-16-45: cổng thư mục rác tên ổ đĩa (cây repo + gốc ổ đĩa trên Windows) và chỗ gọi cổng trong CI.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { addedEntries, driveNamedEntries, driveRootEntries } from '../stray-dirs.ts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const win = process.platform === 'win32';
let tmp = '';
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-stray-'));
  for (const d of ['packages/a/src', 'node_modules/x', 'docs']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(repo, 'scripts/stray-dirs.ts'), ...args], { cwd: tmp, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
};

describe('stray-dirs', () => {
  it('cây sạch → xanh', () => {
    expect(driveNamedEntries(tmp)).toEqual([]);
    expect(run()).toMatchObject({ status: 0, out: expect.stringContaining('không có thư mục rác') });
  });

  // NTFS không cho tên chứa `:`; ở đó rác nằm ở gốc ổ đĩa (ca bên dưới).
  it.skipIf(win)('thư mục `C:\\…` rỗng, ổ khác, file: báo đỏ kèm đường dẫn; bỏ qua node_modules', () => {
    fs.mkdirSync(path.join(tmp, 'packages/a/C:\\aidev'));
    fs.mkdirSync(path.join(tmp, 'd:'));
    fs.writeFileSync(path.join(tmp, 'docs/E:x.txt'), '');
    fs.mkdirSync(path.join(tmp, 'node_modules/x/C:\\y'));
    expect(driveNamedEntries(tmp).sort()).toEqual(['d:', 'docs/E:x.txt', 'packages/a/C:\\aidev']);
    const r = run();
    expect(r.status).toBe(1);
    expect(r.out).toContain('✘ packages/a/C:\\aidev');
  });

  it('gốc ổ đĩa: đọc được trên Windows, rỗng trên hệ khác', () => {
    const roots = driveRootEntries();
    if (win) expect(roots.map((r) => r.toLowerCase())).toContain('c:\\windows');
    else expect(roots).toEqual([]);
  });

  it('chỉ báo mục mới so với danh sách trước khi chạy test', () => {
    expect(addedEntries(['C:\\Users', 'C:\\cũ'], ['C:\\Users', 'C:\\aidev'])).toEqual(['C:\\aidev']);
  });

  it('--save-roots rồi --roots: gốc không đổi → xanh; trên Windows, mục không có trong danh sách trước → đỏ', () => {
    const saved = path.join(tmp, 'roots.json');
    expect(run('--save-roots', saved).status).toBe(0);
    expect(run('--roots', saved).status).toBe(0);
    fs.writeFileSync(saved, JSON.stringify(driveRootEntries().filter((e) => e.toLowerCase() !== 'c:\\windows')));
    expect(run('--roots', saved).status).toBe(win ? 1 : 0);
  });
});

describe('cổng thư mục rác trong CI', () => {
  interface Step { run?: string; if?: string; 'continue-on-error'?: boolean }
  const ci = parse(fs.readFileSync(path.join(repo, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, { steps: Step[] }> };
  const stepsOf = (job: string): Step[] => ci.jobs[job]?.steps ?? [];

  it('gates-light kiểm cây repo; gates Windows ghi gốc ổ đĩa ngay trước khi chạy test và so ngay sau', () => {
    expect(stepsOf('gates-light').map((s) => s.run)).toContain('pnpm stray');
    const runs = stepsOf('gates-test').map((s) => s.run ?? '');
    const at = runs.findIndex((r) => r.startsWith('pnpm test:coverage '));
    expect(runs[at - 1]).toMatch(/^pnpm stray --save-roots "(.+)"$/);
    expect(runs[at + 1]).toBe(runs[at - 1]?.replace('--save-roots', '--roots'));
  });

  it('không bước nào cho qua khi đỏ', () => {
    const steps = [...stepsOf('gates-light'), ...stepsOf('gates-test')].filter((s) => s.run?.startsWith('pnpm stray'));
    expect(steps).toHaveLength(3);
    for (const s of steps) expect(s).not.toHaveProperty('continue-on-error');
  });
});
