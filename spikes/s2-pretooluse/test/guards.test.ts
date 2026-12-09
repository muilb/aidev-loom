import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { interpretResult, PersistentGuard, runGuards, type GuardInput, type GuardSpec } from '../src/guards.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const guard = path.resolve(here, '..', 'guards', 'no-customer-data.ts');
const wt = path.resolve(here, '..');
const input = (paths: string[]): GuardInput => ({
  event: 'pre_tool', provider: 'claude', tool: 'Read', input: {}, paths, cwd: wt, worktree: wt, sessionId: 't', projectPath: wt, readScope: 'worktree',
});
const spec = (args: string[], mode: GuardSpec['mode'] = 'spawn', timeoutMs = 10_000): GuardSpec => ({ name: 'g', argv: [process.execPath, guard, ...args], mode, timeoutMs });

describe('contract guard (02 §7.3) — INV-14 fail-closed', () => {
  it('interpretResult: exit 0 rỗng / JSON / exit 2 / exit khác / JSON sai', () => {
    expect(interpretResult(0, '', '')).toEqual({ decision: 'allow' });
    expect(interpretResult(0, '{"decision":"deny","reason":"r"}', '')).toEqual({ decision: 'deny', reason: 'r' });
    expect(interpretResult(2, '', 'lý do')).toEqual({ decision: 'deny', reason: 'lý do' });
    expect(interpretResult(1, '', '')).toMatchObject({ decision: 'deny' });
    expect(interpretResult(null, '', '')).toMatchObject({ decision: 'deny' });
    expect(interpretResult(0, 'nope', '')).toMatchObject({ decision: 'deny' });
    expect(interpretResult(0, '{"decision":"maybe"}', '')).toMatchObject({ decision: 'deny' });
  });

  it('INV-14 spawn: allow, deny exit 2, stdout sai → deny, timeout → deny, không chạy được → deny', async () => {
    const m = new Map();
    expect((await runGuards([spec([])], input(['C:\\a']), m)).verdict).toEqual({ decision: 'allow' });
    expect((await runGuards([spec([])], input(['C:\\customer-data\\a']), m)).verdict).toMatchObject({ decision: 'deny', reason: expect.stringContaining('no-customer-data') });
    expect((await runGuards([spec(['--garbage'])], input(['C:\\a']), m)).verdict).toMatchObject({ decision: 'deny' });
    expect((await runGuards([spec(['--hang'], 'spawn', 800)], input(['C:\\a']), m)).verdict).toMatchObject({ decision: 'deny', reason: expect.stringContaining('quá') });
    const missing: GuardSpec = { name: 'x', argv: ['C:\\khong-ton-tai\\guard.exe'], mode: 'spawn', timeoutMs: 5000 };
    expect((await runGuards([missing], input([]), m)).verdict).toMatchObject({ decision: 'deny' });
  });

  it('match.tools: guard chỉ chạy cho tool khai báo', async () => {
    const g = { ...spec([]), tools: ['Bash'] };
    expect((await runGuards([g], input(['C:\\customer-data']), new Map())).verdict).toEqual({ decision: 'allow' });
  });

  const live = new Map<string, PersistentGuard>();
  afterAll(() => {
    for (const g of live.values()) g.stop();
  });

  it('INV-14 persistent: allow/deny theo dòng; treo → deny rồi khởi động lại', async () => {
    const g = spec(['--lines'], 'persistent');
    expect((await runGuards([g], input(['C:\\a']), live)).verdict).toEqual({ decision: 'allow' });
    expect((await runGuards([g], input(['C:\\customer-data']), live)).verdict).toMatchObject({ decision: 'deny' });
    const hang = new PersistentGuard({ ...spec(['--hang'], 'persistent', 800), name: 'hang' }, wt);
    expect(await hang.check(input([]))).toMatchObject({ decision: 'deny', reason: expect.stringContaining('quá') });
    hang.stop();
  });

  it('nhiều guard: deny đầu tiên theo thứ tự khai báo, cả khi chạy song song', async () => {
    const a: GuardSpec = { ...spec([]), name: 'a' };
    const b: GuardSpec = { ...spec(['--garbage']), name: 'b' };
    const r = await runGuards([a, b], input(['C:\\customer-data']), new Map(), true);
    expect(r.guard).toBe('a');
  });
});
