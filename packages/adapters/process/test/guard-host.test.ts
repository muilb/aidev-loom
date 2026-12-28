// T-06-24: GuardScriptHost với script Node thật (02 §7.3 bước 4): persistent JSON-lines, spawn exit 0 / 2 / khác,
// timeout, JSON sai, process chết → deny (fail-closed) rồi khởi động lại; kill cây khi đóng session.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGuardScriptHost, createProcessRunner, type GuardScriptHost, type GuardSpec } from '../src/index.ts';
import { alive, FIXTURES, readPids, sleep, tempDir, waitPids } from './helpers.ts';

const GUARD = path.join(FIXTURES, 'guard.ts');
const node = process.execPath;
const input = (tool: string) => ({ event: 'pre_tool', provider: 'claude', tool, input: {}, paths: [], sessionId: 's1' });

let hosts: GuardScriptHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.map((h) => h.closeAll()));
  hosts = [];
});

function host(): GuardScriptHost {
  const h = createGuardScriptHost({ processRunner: createProcessRunner(), parentEnv: { ...process.env, AIDEV_GUARD_SECRET: 'không truyền' } });
  hosts.push(h);
  return h;
}

const persistent = (pidFile: string, timeout = 1): GuardSpec => ({ name: 'p', run: [node, GUARD, 'persistent', pidFile], mode: 'persistent', timeout });
const spawnGuard = (mode: string, timeout = 5): GuardSpec => ({ name: mode, run: [node, GUARD, mode], mode: 'spawn', timeout });

describe('T-06-24 GuardScriptHost persistent', () => {
  it('AC-06-15: khởi động lúc mở session (≤ 1 s), deny có lý do, allow cho qua; cùng một process cho mọi câu', async () => {
    const dir = tempDir('guard p ');
    const pidFile = path.join(dir, 'pids');
    const h = host();
    const t = Date.now();
    await h.open('s1', [persistent(pidFile)], { cwd: dir });
    expect(Date.now() - t).toBeLessThan(1_500);
    await waitPids(pidFile, 1);
    expect(await h.ask('s1', 'p', input('Read'))).toEqual({ decision: 'deny', reason: 'x' });
    expect(await h.ask('s1', 'p', input('Write'))).toEqual({ decision: 'allow' });
    const both = await Promise.all([h.ask('s1', 'p', input('Read')), h.ask('s1', 'p', input('Glob'))]);
    expect(both.map((v) => v.decision)).toEqual(['deny', 'allow']);
    expect(readPids(pidFile)).toHaveLength(1);
  });

  it.each(['Hang', 'Bad', 'Die', 'WrongId'])('AC-06-16, INV-14: %s → deny rồi khởi động lại process', async (tool) => {
    const dir = tempDir('guard fail ');
    const pidFile = path.join(dir, 'pids');
    const h = host();
    // Hang chờ hết timeout 1 s; lỗi khác phải deny ngay (không đợi timeout 10 s).
    await h.open('s1', [persistent(pidFile, tool === 'Hang' ? 1 : 10)], { cwd: dir });
    const [first] = await waitPids(pidFile, 1);
    const t = Date.now();
    const v = await h.ask('s1', 'p', input(tool));
    expect(v.decision).toBe('deny');
    expect(Date.now() - t).toBeLessThan(3_000);
    await sleep(300);
    expect(alive(first ?? 0)).toBe(false);
    expect(await h.ask('s1', 'p', input('Write'))).toEqual({ decision: 'allow' });
    expect(readPids(pidFile)).toHaveLength(2);
  });

  it('INV-14: lệnh không có / guard chưa mở / session lạ → deny', async () => {
    const dir = tempDir('guard missing ');
    const h = host();
    await h.open('s1', [{ name: 'x', run: ['khong-co-lenh-nay-aidev'], mode: 'persistent', timeout: 1 }], { cwd: dir });
    expect((await h.ask('s1', 'x', input('Read'))).decision).toBe('deny');
    expect((await h.ask('s1', 'khac', input('Read'))).decision).toBe('deny');
    expect((await h.ask('s2', 'x', input('Read'))).decision).toBe('deny');
  });

  it('cwd = worktree, env allowlist (biến ngoài allowlist không tới guard)', async () => {
    const dir = tempDir('guard env ');
    const h = host();
    await h.open('s1', [persistent(path.join(dir, 'pids'))], { cwd: dir });
    const v = await h.ask('s1', 'p', input('Env'));
    if (v.decision !== 'deny') throw new Error('cần deny');
    const seen = JSON.parse(v.reason) as { cwd: string; env: string[] };
    expect(fs.realpathSync(seen.cwd).toLowerCase()).toBe(fs.realpathSync(dir).toLowerCase());
    expect(seen.env).not.toContain('AIDEV_GUARD_SECRET');
  });

  it('đóng session → kill cây, câu đang chờ bị deny, câu sau deny', async () => {
    const dir = tempDir('guard close ');
    const pidFile = path.join(dir, 'pids');
    const h = host();
    await h.open('s1', [persistent(pidFile, 10)], { cwd: dir });
    const [pid] = await waitPids(pidFile, 1);
    const hanging = h.ask('s1', 'p', input('Hang'));
    await sleep(100);
    const t = Date.now();
    await h.close('s1');
    expect(await hanging).toEqual({ decision: 'deny', reason: 'guard p: session đã đóng' });
    expect(Date.now() - t).toBeLessThan(1_000);
    await sleep(300);
    expect(alive(pid ?? 0)).toBe(false);
    expect((await h.ask('s1', 'p', input('Write'))).decision).toBe('deny');
  });
});

describe('T-06-24 GuardScriptHost spawn', () => {
  const ask = async (g: GuardSpec) => {
    const h = host();
    await h.open('s1', [g], { cwd: tempDir('guard spawn ') });
    return h.ask('s1', g.name, input('Read'));
  };

  it('AC-06-15: exit 0 + rỗng → allow; exit 0 + JSON deny → lý do; exit 2 → deny lý do từ stderr', async () => {
    expect(await ask(spawnGuard('spawn-ok'))).toEqual({ decision: 'allow' });
    expect(await ask(spawnGuard('spawn-json-deny'))).toEqual({ decision: 'deny', reason: 'không cho' });
    expect(await ask(spawnGuard('spawn-exit2'))).toEqual({ decision: 'deny', reason: 'lý do từ stderr' });
  });

  it('input JSON qua stdin', async () => {
    const v = await ask(spawnGuard('spawn-echo'));
    if (v.decision !== 'deny') throw new Error('cần deny');
    expect(JSON.parse(v.reason)).toMatchObject({ event: 'pre_tool', tool: 'Read', sessionId: 's1' });
  });

  it.each(['spawn-exit1', 'spawn-bad'])('AC-06-16, INV-14: %s → deny', async (mode) => {
    expect((await ask(spawnGuard(mode))).decision).toBe('deny');
  });

  it('AC-06-16, INV-14: timeout → deny', async () => {
    const t = Date.now();
    const v = await ask(spawnGuard('spawn-hang', 1));
    expect(v).toEqual({ decision: 'deny', reason: 'guard spawn-hang: quá thời gian 1 s' });
    expect(Date.now() - t).toBeLessThan(8_000);
  });
});
