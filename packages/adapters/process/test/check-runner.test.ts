// T-08-02: `createCheckRunners` với ProcessRunner giả (chạy trên mọi OS) — exit 0 / 2 / khác, chạy lại (R4, Q-F08-1),
// timeout / output_limit / huỷ, `shared_cache` (R1b), `setup` theo hash lockfile, che secret (INV-12).
import fs from 'node:fs';
import path from 'node:path';
import {
  type CheckDef, type CheckRunRequest, CheckRunResultSchema, type ProcessResult, type ProcessRunner, REDACTED, type ShellRunRequest,
} from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { SETUP_NO_CACHE_DIRS_WARNING, createCheckRunners, lockfileHash, sharedCacheDir } from '../src/index.ts';
import { tempDir } from './helpers.ts';

const FAKE_KEY = ['sk', 'test'.repeat(5)].join('-');

type Step = Partial<ProcessResult>;
const res = (s: Step): ProcessResult => ({
  outcome: 'exited',
  exitCode: 0,
  stdout: '',
  stderr: '',
  truncated: false,
  durationMs: 5,
  treeKill: 'job-object',
  ...s,
});

/** ProcessRunner giả: trả lần lượt theo kịch bản theo lệnh (`commandLine`); ghi lại mọi request. */
function fakeRunner(script: Record<string, Step[]>) {
  const calls: ShellRunRequest[] = [];
  const runner: ProcessRunner = {
    run: () => Promise.reject(new Error('không dùng')),
    runShell(req) {
      calls.push(req);
      const queue = script[req.commandLine] ?? [];
      return Promise.resolve(res(queue.length > 1 ? (queue.shift() ?? {}) : (queue[0] ?? {})));
    },
  };
  return { runner, calls, count: (cmd: string) => calls.filter((c) => c.commandLine === cmd).length };
}

function setup(script: Record<string, Step[]>) {
  const home = tempDir('check home ');
  const worktree = tempDir('check wt ');
  const out = path.join(home, 'sessions', 's1', 'artifacts', 'checks');
  const fake = fakeRunner(script);
  const runners = createCheckRunners({ aidevHome: home, processRunner: fake.runner });
  return { home, worktree, out, fake, runner: runners.at(out), runners };
}

/** `cache_dirs` cho check có `setup`: có `cache_dirs` thì `setup` mới được bỏ qua theo hash lockfile. */
const NM = { cacheDirs: ['node_modules'] } as const;

function req(worktree: string, def: Partial<CheckDef> = {}, extra: Partial<CheckRunRequest> = {}): CheckRunRequest {
  return {
    projectId: 'p1',
    sessionSeq: 7,
    worktree,
    def: { name: 'unit', run: 'npm test', timeoutSec: 900, continueOnFail: false, retryOnFlaky: 0, ...def },
    cacheDirs: [],
    sharedCache: {},
    ...extra,
  };
}

describe('CheckRunner — trạng thái theo exit code (02 §6.2)', () => {
  it('exit 0 → passed; cwd = worktree, timeout theo giây, output vào thư mục session; hợp schema', async () => {
    const t = setup({ 'npm test': [{ exitCode: 0, stdout: '{"summary":"412 passed"}' }] });
    const r = await t.runner.run(req(t.worktree));
    expect(r).toMatchObject({ name: 'unit', status: 'passed', exitCode: 0, summary: '412 passed', findings: [], cached: false, flaky: false });
    expect(t.fake.calls[0]).toMatchObject({ commandLine: 'npm test', cwd: t.worktree, timeoutMs: 900_000 });
    expect(path.dirname(r.outputPath)).toBe(t.out);
    expect(fs.readFileSync(r.outputPath, 'utf8')).toContain('412 passed');
    expect(CheckRunResultSchema.safeParse(r).success).toBe(true);
  });

  it('AC-08-08: stdout in {"summary":"412 passed"} nhưng exit 1 → failed', async () => {
    const t = setup({ 'npm test': [{ exitCode: 1, stdout: 'x\n{"summary":"412 passed"}' }] });
    const r = await t.runner.run(req(t.worktree));
    expect(r.status).toBe('failed');
    expect(r.exitCode).toBe(1);
    expect(r.summary).toBe('412 passed');
  });

  it('AC-08-04 (runner): exit 2 ba lần → env_error, chạy đúng 3 lần; exit 2 rồi 0 → passed', async () => {
    const t = setup({ 'npm test': [{ exitCode: 2 }], 'npm run lint': [{ exitCode: 2 }, { exitCode: 0 }] });
    const r = await t.runner.run(req(t.worktree));
    expect(r.status).toBe('env_error');
    expect(r.exitCode).toBe(2);
    expect(t.fake.count('npm test')).toBe(3);
    const ok = await t.runner.run(req(t.worktree, { name: 'lint', run: 'npm run lint' }));
    expect(ok.status).toBe('passed');
    expect(ok.flaky).toBe(false);
    expect(t.fake.count('npm run lint')).toBe(2);
  });

  it('retry_on_flaky (Q-F08-1): exit 1 rồi 0 → passed kèm flaky; hết lượt → failed; exit 2 không tốn lượt flaky', async () => {
    const t = setup({ a: [{ exitCode: 1 }, { exitCode: 0 }], b: [{ exitCode: 1 }], c: [{ exitCode: 2 }, { exitCode: 1 }, { exitCode: 0 }] });
    expect(await t.runner.run(req(t.worktree, { run: 'a', retryOnFlaky: 1 }))).toMatchObject({ status: 'passed', flaky: true });
    expect(await t.runner.run(req(t.worktree, { run: 'b', retryOnFlaky: 2 }))).toMatchObject({ status: 'failed', flaky: false });
    expect(t.fake.count('b')).toBe(3);
    expect(await t.runner.run(req(t.worktree, { run: 'c', retryOnFlaky: 1 }))).toMatchObject({ status: 'passed', flaky: true });
    expect(t.fake.count('c')).toBe(3);
  });

  it('timeout = fail lý do timeout; output 10 MB → fail lý do output_limit; không chạy lại', async () => {
    const t = setup({
      slow: [{ outcome: 'timeout', exitCode: null }],
      big: [{ outcome: 'output_limit', exitCode: null }],
      burst: [{ exitCode: 0, truncated: true }],
    });
    expect(await t.runner.run(req(t.worktree, { run: 'slow', retryOnFlaky: 3 }))).toMatchObject({ status: 'failed', reason: 'timeout', exitCode: null });
    expect(await t.runner.run(req(t.worktree, { run: 'big', retryOnFlaky: 3 }))).toMatchObject({ status: 'failed', reason: 'output_limit' });
    // ghi quá 10 MB rồi tự thoát exit 0 trước khi bị kill → vẫn output_limit
    expect(await t.runner.run(req(t.worktree, { run: 'burst', retryOnFlaky: 3 }))).toMatchObject({ status: 'failed', reason: 'output_limit', exitCode: 0 });
    expect(t.fake.calls).toHaveLength(3);
  });

  it('không spawn được → env_error; huỷ khi đang chạy → cancelled, không finding', async () => {
    const t = setup({ nope: [{ outcome: 'spawn_error', exitCode: null, error: 'ENOENT' }], kill: [{ outcome: 'aborted', exitCode: null, stdout: 'partial' }] });
    expect((await t.runner.run(req(t.worktree, { run: 'nope' }))).status).toBe('env_error');
    expect(await t.runner.run(req(t.worktree, { run: 'kill' }))).toMatchObject({ status: 'cancelled', findings: [] });
  });

  it('huỷ trước khi bắt đầu → cancelled, không chạy lệnh, không làm sạch cây', async () => {
    const home = tempDir('check home ');
    const fake = fakeRunner({});
    let cleaned = 0;
    const runner = createCheckRunners({ aidevHome: home, processRunner: fake.runner, cleanTree: () => Promise.resolve(void cleaned++) }).at(home);
    const ac = new AbortController();
    ac.abort();
    const r = await runner.run(req(home), ac.signal);
    expect(r.status).toBe('cancelled');
    expect(fake.calls).toHaveLength(0);
    expect(cleaned).toBe(0);
  });

  it('huỷ trong lúc làm sạch cây → cancelled, không chạy lệnh; làm sạch lỗi mà không huỷ → vẫn là lỗi', async () => {
    const home = tempDir('check home ');
    const fake = fakeRunner({});
    const ac = new AbortController();
    const cleanTree = () => (ac.abort(), Promise.reject(new Error('aborted')));
    const runner = createCheckRunners({ aidevHome: home, processRunner: fake.runner, cleanTree }).at(home);
    expect((await runner.run(req(home), ac.signal)).status).toBe('cancelled');
    expect(fake.calls).toHaveLength(0);
    await expect(runner.run(req(home))).rejects.toThrow('aborted');
  });

  it('tín hiệu huỷ truyền xuống ProcessRunner (kill cả cây ở adapter)', async () => {
    const t = setup({ 'npm test': [{}] });
    const ac = new AbortController();
    await t.runner.run(req(t.worktree), ac.signal);
    expect(t.fake.calls[0]?.signal).toBe(ac.signal);
  });
});

describe('CheckRunner — môi trường, cây sạch, setup', () => {
  it('R1b / AC-08-11 (runner): shared_cache → biến env trỏ <AIDEV_HOME>/cache/<projectId>/<tên>, dùng chung giữa worktree', async () => {
    const t = setup({ 'npm ci': [{}] });
    const other = tempDir('check wt2 ');
    const shared = { sharedCache: { npm_config_cache: 'npm' } };
    await t.runner.run(req(t.worktree, { run: 'npm ci' }, shared));
    await t.runners.at(path.join(t.home, 'sessions', 's2')).run(req(other, { run: 'npm ci' }, shared));
    const dir = sharedCacheDir(t.home, 'p1', 'npm');
    expect(fs.statSync(dir).isDirectory()).toBe(true);
    expect(t.fake.calls.map((c) => c.setEnv?.['npm_config_cache'])).toEqual([dir, dir]);
  });

  it('làm sạch cây trước setup, giữ cache_dirs; lỗi làm sạch ném ra nguyên (bước quyết định dirty_tree)', async () => {
    const home = tempDir('check home ');
    const fake = fakeRunner({ 'npm ci': [{}], 'npm test': [{}] });
    const order: string[] = [];
    const runner = createCheckRunners({
      aidevHome: home,
      processRunner: {
        ...fake.runner,
        runShell: (r) => {
          order.push(r.commandLine);
          return fake.runner.runShell(r);
        },
      },
      cleanTree: (r) => {
        order.push(`clean ${r.keepDirs.join(',')}`);
        return Promise.resolve();
      },
    }).at(home);
    await runner.run(req(home, { setup: 'npm ci' }, { cacheDirs: ['node_modules'] }));
    expect(order).toEqual(['clean node_modules', 'npm ci', 'npm test']);
    const failing = createCheckRunners({ aidevHome: home, processRunner: fake.runner, cleanTree: () => Promise.reject(new Error('dirty_tree')) }).at(home);
    await expect(failing.run(req(home))).rejects.toThrow('dirty_tree');
  });

  it('setup bỏ qua khi hash lockfile ở gốc không đổi; lockfile gốc đổi → chạy lại', async () => {
    const t = setup({ 'npm ci': [{}], 'npm test': [{}] });
    fs.mkdirSync(path.join(t.worktree, 'node_modules'));
    fs.writeFileSync(path.join(t.worktree, 'package-lock.json'), '{"v":1}');
    const r1 = await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    expect(t.fake.count('npm ci')).toBe(1);
    expect(fs.readFileSync(r1.outputPath, 'utf8')).toContain('# setup #1: npm ci');
    fs.writeFileSync(path.join(t.worktree, 'package-lock.json'), '{"v":2}');
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    expect(t.fake.count('npm ci')).toBe(2);
    expect(t.fake.count('npm test')).toBe(3);
  });

  it.each(['bun.lock', 'bun.lockb', 'composer.lock'])('F08 R5: %s đổi → setup chạy lại', async (name) => {
    const t = setup({ 'cai-goi': [{}], 'npm test': [{}] });
    fs.mkdirSync(path.join(t.worktree, 'node_modules'));
    for (const [text, runs] of [['1', 1], ['1', 1], ['2', 2]] as const) {
      fs.writeFileSync(path.join(t.worktree, name), text);
      await t.runner.run(req(t.worktree, { setup: 'cai-goi' }, NM));
      expect(t.fake.count('cai-goi')).toBe(runs);
    }
  });

  it('giới hạn đã biết (Q-F08-1): lockfile ở thư mục con đổi → setup KHÔNG chạy lại', async () => {
    const t = setup({ 'npm ci': [{}], 'npm test': [{}] });
    fs.mkdirSync(path.join(t.worktree, 'node_modules'));
    fs.mkdirSync(path.join(t.worktree, 'web'));
    fs.writeFileSync(path.join(t.worktree, 'web', 'package-lock.json'), '{"v":1}');
    const before = lockfileHash(t.worktree);
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    fs.writeFileSync(path.join(t.worktree, 'web', 'package-lock.json'), '{"v":2}');
    expect(lockfileHash(t.worktree)).toBe(before);
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    expect(t.fake.count('npm ci')).toBe(1);
  });

  it('setup fail → kết quả của setup, không chạy run, lần sau chạy lại setup', async () => {
    const t = setup({ 'npm ci': [{ exitCode: 1, stderr: 'E404' }, { exitCode: 0 }], 'npm test': [{}] });
    const r = await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    expect(r).toMatchObject({ status: 'failed', exitCode: 1 });
    expect(r.findings[0]?.message).toContain('E404');
    expect(t.fake.count('npm test')).toBe(0);
    expect((await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM))).status).toBe('passed');
    expect(t.fake.count('npm ci')).toBe(2);
  });

  it('review #184 (Owner chốt 2026-12-18): setup mà cache_dirs rỗng → setup chạy lại mọi lần dù lockfile không đổi, log có cảnh báo', async () => {
    const t = setup({ 'npm ci': [{}], 'npm test': [{}] });
    fs.writeFileSync(path.join(t.worktree, 'package-lock.json'), '{"v":1}');
    const r1 = await t.runner.run(req(t.worktree, { setup: 'npm ci' }));
    const r2 = await t.runner.run(req(t.worktree, { setup: 'npm ci' }));
    expect([r1.status, r2.status]).toEqual(['passed', 'passed']);
    expect(t.fake.count('npm ci')).toBe(2);
    expect(t.fake.count('npm test')).toBe(2);
    expect(fs.readFileSync(r2.outputPath, 'utf8')).toContain(SETUP_NO_CACHE_DIRS_WARNING.trim());
    // Không có setup → không cảnh báo.
    expect(fs.readFileSync((await t.runner.run(req(t.worktree))).outputPath, 'utf8')).not.toContain('cache_dirs rỗng');
  });

  it('khoá bỏ qua setup gồm worktree: worktree khác cùng lockfile + cùng lệnh setup → setup vẫn chạy ở worktree đó', async () => {
    const t = setup({ 'npm ci': [{}], 'npm test': [{}] });
    const other = tempDir('check wt2 ');
    for (const wt of [t.worktree, other]) {
      fs.mkdirSync(path.join(wt, 'node_modules'));
      fs.writeFileSync(path.join(wt, 'package-lock.json'), '{"v":1}');
    }
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    await t.runner.run(req(other, { setup: 'npm ci' }, NM));
    expect(t.fake.calls.filter((c) => c.commandLine === 'npm ci').map((c) => c.cwd)).toEqual([t.worktree, other]);
    await t.runner.run(req(other, { setup: 'npm ci' }, NM));
    expect(t.fake.count('npm ci')).toBe(2);
  });

  it('worktree xoá rồi tạo lại cùng đường dẫn (cache_dirs mất) → setup chạy lại dù hash lockfile không đổi', async () => {
    const t = setup({ 'npm ci': [{}], 'npm test': [{}] });
    fs.mkdirSync(path.join(t.worktree, 'node_modules'));
    fs.writeFileSync(path.join(t.worktree, 'package-lock.json'), '{"v":1}');
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    fs.rmSync(path.join(t.worktree, 'node_modules'), { recursive: true });
    await t.runner.run(req(t.worktree, { setup: 'npm ci' }, NM));
    expect(t.fake.count('npm ci')).toBe(2);
  });
});

describe('CheckRunner — output (INV-12)', () => {
  it('file output và finding đã che secret; mỗi lần chạy một file mới', async () => {
    const t = setup({ 'npm test': [{ exitCode: 1, stdout: `using token=${FAKE_KEY}`, stderr: FAKE_KEY }] });
    const r1 = await t.runner.run(req(t.worktree));
    const r2 = await t.runner.run(req(t.worktree));
    expect(r1.outputPath).not.toBe(r2.outputPath);
    const log = fs.readFileSync(r1.outputPath, 'utf8');
    expect(log).not.toContain(FAKE_KEY);
    expect(log).toContain(REDACTED);
    expect(JSON.stringify(r1.findings)).not.toContain(FAKE_KEY);
  });
});
