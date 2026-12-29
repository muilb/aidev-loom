// S6: kill cả cây tiến trình (Job Object vs taskkill), NFR-05 (dừng hẳn ≤ 10 s), output qua file tạm.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProcessRunner, createTreeKiller, finishTreeKills, treeKillFallback } from '../src/index.ts';
import { CHAIN, FIXTURES, PRINT, alive, killAll, readPids, sleep, tempDir, waitDead, waitPids } from './helpers.ts';

const win = process.platform === 'win32';
const leftovers: number[] = [];
afterEach(() => killAll(leftovers.splice(0)));

async function runChain(mode: string, treeKill: 'job-object' | 'taskkill', deadWaitMs = 5_000) {
  const dir = tempDir();
  const pidfile = path.join(dir, 'pids.txt');
  const runner = createProcessRunner({ treeKill });
  const ac = new AbortController();
  const done = runner.run({ command: process.execPath, args: [CHAIN, '3', pidfile, mode], cwd: dir, timeoutMs: 60_000, signal: ac.signal });
  const pids = await waitPids(pidfile, 4);
  leftovers.push(...pids);
  // mode `orphan`: tầng giữa (pid thứ hai trong file) tự thoát sau 200 ms. Chờ nó chết rồi mới abort: abort sớm hơn thì
  // cây còn nguyên, `taskkill /T` giết hết và trường hợp "cháu mất cha" không được kiểm (test đỏ trên máy chạy nhanh).
  if (mode === 'orphan') {
    const mid = pids[1];
    if (mid === undefined || (await waitDead([mid], 5_000)) < 0) throw new Error(`tầng giữa chưa thoát: ${pids.join(',')}`);
  }
  const t0 = Date.now();
  ac.abort();
  const result = await done;
  const deadMs = await waitDead(pids, deadWaitMs);
  return { result, pids, deadMs, totalStopMs: deadMs < 0 ? -1 : Date.now() - t0, survivors: pids.filter(alive) };
}

describe.runIf(win)('kill cây tiến trình (Windows)', () => {
  it('Job Object có sẵn trên Windows x64 (koffi nạp được)', () => {
    expect(createTreeKiller().method).toBe(process.arch === 'x64' ? 'job-object' : 'taskkill');
  });

  for (const mode of ['tree', 'orphan', 'detached']) {
    it(`Job Object: abort kill cả cây 4 tầng, mode=${mode}, NFR-05 ≤ 10 s`, async () => {
      const r = await runChain(mode, 'job-object');
      expect(r.result.outcome).toBe('aborted');
      expect(r.result.treeKill).toBe('job-object');
      expect(r.survivors).toEqual([]);
      expect(r.totalStopMs).toBeGreaterThanOrEqual(0);
      expect(r.totalStopMs).toBeLessThan(10_000);
    });
  }

  it('taskkill /T /F bỏ sót cháu đã mất cha (lý do chọn Job Object — ADR-006)', async () => {
    const r = await runChain('orphan', 'taskkill', 1_500);
    expect(r.result.treeKill).toBe('taskkill');
    expect(r.survivors.length).toBeGreaterThan(0);
  });

  it('timeout → outcome timeout, cả cây chết', async () => {
    const dir = tempDir();
    const pidfile = path.join(dir, 'pids.txt');
    const res = await createProcessRunner().run({ command: process.execPath, args: [CHAIN, '2', pidfile, 'detached'], cwd: dir, timeoutMs: 1_500 });
    const pids = readPids(pidfile);
    leftovers.push(...pids);
    expect(res.outcome).toBe('timeout');
    expect(res.exitCode).toBeNull();
    expect(res.stopMs).toBeLessThan(10_000);
    expect(await waitDead(pids, 5_000)).toBeGreaterThanOrEqual(0);
  });

  it('process gốc thoát bình thường → hậu duệ nền vẫn bị kill (02 §6.3: kill cả cây khi xong)', async () => {
    const dir = tempDir();
    const pidfile = path.join(dir, 'pids.txt');
    const res = await createProcessRunner().run({ command: process.execPath, args: [CHAIN, '2', pidfile, 'background'], cwd: dir, timeoutMs: 30_000 });
    const pids = readPids(pidfile);
    leftovers.push(...pids);
    expect(res.outcome).toBe('exited');
    expect(res.exitCode).toBe(0);
    expect(pids.length).toBeGreaterThanOrEqual(2);
    expect(await waitDead(pids, 5_000)).toBeGreaterThanOrEqual(0);
  });

  it('engine crash (bị kill) → OS đóng handle job → cả cây chết (KILL_ON_JOB_CLOSE)', async () => {
    const dir = tempDir();
    const pidfile = path.join(dir, 'pids.txt');
    const engine = spawn(process.execPath, [path.join(FIXTURES, 'engine.ts'), pidfile], { stdio: 'ignore', windowsHide: true });
    const pids = await waitPids(pidfile, 4);
    leftovers.push(...pids);
    engine.kill();
    expect(await waitDead(pids, 5_000)).toBeGreaterThanOrEqual(0);
  });
});

describe.runIf(win)('T-08-19: dự phòng taskkill khi không nạp được koffi (Windows)', () => {
  /** Chạy fixture tới khi "engine" thoát; trả các dòng JSON nó in ra và pid của cây check (cmd.exe → node → node). */
  function quit(mode: 'abort-exit' | 'exit' | 'close') {
    const pidfile = path.join(tempDir(), 'pids.txt');
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [path.join(FIXTURES, 'engine-fallback.ts'), mode, pidfile], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
    const pids = readPids(pidfile);
    leftovers.push(...pids);
    return { pids, ms: Date.now() - t0, stderr: r.stderr, lines: r.stdout.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as unknown) };
  }
  const warning = { reason: 'koffi_unavailable', message: 'koffi bị chặn (fixture)' };

  // Trước T-08-19 hai ca đầu để sót cả hai process node: engine thoát thì Windows giết luôn `taskkill` vừa gọi (AC-16-14).
  for (const mode of ['abort-exit', 'exit', 'close'] as const) {
    it(`T-08-19, AC-16-14: engine thoát (${mode}) → không còn process nào của check; có báo cảnh báo`, async () => {
      const r = quit(mode);
      expect(r.stderr).toBe('');
      expect(r.lines).toEqual(mode === 'close' ? [warning, { finished: true }] : [warning]);
      expect(r.pids).toHaveLength(2);
      expect(await waitDead(r.pids, 1_000)).toBeGreaterThanOrEqual(0);
    });
  }

  it('T-08-19, AC-08-07: huỷ lúc engine đang chạy → taskkill giết cả cây khi không ai mất cha', async () => {
    const r = await runChain('tree', 'taskkill');
    expect(r.result).toMatchObject({ outcome: 'aborted', treeKill: 'taskkill' });
    expect(r.survivors).toEqual([]);
  });

  it('T-08-19: Job Object dùng được → không cảnh báo, kể cả khi gán job hụt vì process đã thoát; không có gì phải chờ', async () => {
    const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore', windowsHide: true });
    await new Promise((resolve) => child.on('exit', resolve));
    const tree = createTreeKiller().attach(child.pid as number);
    expect(tree.method).toBe('taskkill');
    tree.dispose();
    expect(treeKillFallback()).toBeNull();
    expect(finishTreeKills(0)).toBe(true);
  });
});

describe.runIf(win)('output ra file tạm', () => {
  it('giữ đủ output khi process ghi rồi process.exit() ngay; exit code giữ nguyên', async () => {
    const res = await createProcessRunner().run({ command: process.execPath, args: [PRINT, 'bytes', String(3 * 1024 * 1024), '2'], cwd: FIXTURES, timeoutMs: 30_000 });
    expect(res.outcome).toBe('exited');
    expect(res.exitCode).toBe(2);
    expect(res.stdout.length).toBe(3 * 1024 * 1024 + 3);
    expect(res.stdout.endsWith('END')).toBe(true);
    expect(res.truncated).toBe(false);
  });

  it('vượt maxOutputBytes → kill cả cây, outcome output_limit, trả phần cuối', async () => {
    const res = await createProcessRunner().run({
      command: process.execPath,
      args: ['-e', "const s='y'.repeat(65536);setInterval(()=>process.stdout.write(s),1)"],
      cwd: FIXTURES,
      timeoutMs: 30_000,
      maxOutputBytes: 1024 * 1024,
    });
    expect(res.outcome).toBe('output_limit');
    expect(res.truncated).toBe(true);
    expect(res.stdout.length).toBe(1024 * 1024);
  });

  it('stdin được ghi rồi đóng', async () => {
    const res = await createProcessRunner().run({
      command: process.execPath,
      args: ['-e', "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(s.toUpperCase()))"],
      cwd: FIXTURES,
      timeoutMs: 30_000,
      stdin: 'xin chào',
    });
    expect(res.stdout).toBe('XIN CHÀO');
  });

  it('không spawn được → spawn_error, không ném lỗi; file tạm được dọn', async () => {
    const tmp = tempDir();
    const res = await createProcessRunner({ tempDir: tmp }).run({ command: 'khong-co-lenh-nay-s6', args: [], cwd: FIXTURES, timeoutMs: 1_000 });
    expect(res.outcome).toBe('spawn_error');
    expect(res.error).toMatch(/khong-co-lenh-nay-s6/);
    await sleep(50);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('đã abort trước khi chạy → aborted, không spawn', async () => {
    const res = await createProcessRunner().run({ command: process.execPath, args: ['-v'], cwd: FIXTURES, timeoutMs: 1_000, signal: AbortSignal.abort() });
    expect(res.outcome).toBe('aborted');
  });
});
