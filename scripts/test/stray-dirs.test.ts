// T-16-45: cổng thư mục rác tên ổ đĩa (cây repo + gốc ổ đĩa trên Windows) và chỗ gọi cổng trong CI.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { addedEntries, driveNamedEntries, driveRootEntries, leftTestTemps } from '../stray-dirs.ts';
import { TEST_TEMP_MARK } from '../test-temp.ts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const win = process.platform === 'win32';
let tmp = '';
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-stray-'));
  for (const d of ['packages/a/src', 'node_modules/x', 'docs']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** Số của một tiến trình vừa tắt. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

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

describe('thư mục tạm của test (T-16-64)', () => {
  it('test xong mà còn sót → thử xoá lại, được thì xanh; không được thì kể từng mục; bỏ qua lượt đang chạy', () => {
    const saved = path.join(tmp, 'roots.json');
    const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp };
    const check = (flag: string) => spawnSync(process.execPath, [path.join(repo, 'scripts/stray-dirs.ts'), flag, saved], { cwd: tmp, env, encoding: 'utf8' });
    expect(check('--save-roots').status).toBe(0);
    expect(check('--roots').status).toBe(0);
    const [a, b] = [deadPid(), deadPid()];
    for (const d of [`aidt-${a}/engine a`, `aidt-${a}/repo b`, `aidt-${b}`, `aidt-${process.pid}/đang chạy`]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    for (const pid of [a, b, process.pid]) fs.writeFileSync(path.join(tmp, `aidt-${pid}`, TEST_TEMP_MARK), '');
    // Xoá không được → kể từng mục; lượt đang chạy thì không đụng.
    expect(leftTestTemps(tmp, () => false).map((p) => path.relative(tmp, p).replaceAll('\\', '/')).sort()).toEqual([`aidt-${a}/engine a`, `aidt-${a}/repo b`, `aidt-${b}`].sort());
    expect(check('--roots').status).toBe(0);
    expect(fs.readdirSync(tmp).filter((n) => n.startsWith('aidt-'))).toEqual([`aidt-${process.pid}`]);
  });
});

describe('thư mục tạm bị giữ (T-16-64)', () => {
  // Chỉ Windows không cho xoá thư mục mà một tiến trình đang đứng trong đó.
  it.runIf(win)('tiến trình do test mở còn chạy → CI đỏ, nói còn mấy mục', async () => {
    const held = path.join(tmp, `aidt-${deadPid()}`, 'engine');
    fs.mkdirSync(held, { recursive: true });
    fs.writeFileSync(path.join(held, '..', TEST_TEMP_MARK), '');
    const saved = path.join(tmp, 'roots.json');
    fs.writeFileSync(saved, JSON.stringify(driveRootEntries()));
    const child = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: held, stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      await once(child.stdout, 'data');
      const r = spawnSync(process.execPath, [path.join(repo, 'scripts/stray-dirs.ts'), '--roots', saved], { cwd: tmp, env: { ...process.env, TEMP: tmp, TMP: tmp }, encoding: 'utf8' });
      expect([r.status, r.stderr]).toEqual([1, expect.stringContaining('còn 1 mục trong thư mục tạm')]);
    } finally {
      child.kill();
      await once(child, 'exit');
    }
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
