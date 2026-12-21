// T-06-23 (02 §7.3 bước 4, INV-14, INV-21): guard script của session với `GuardScriptHost` giả.
import type { GuardDef, TrustDiff } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSessionGuards, createToolGuard, GUARD_GRACE_MS, type GuardHost, type GuardInput, type GuardScriptHost, type GuardSpec, type SessionGuardsOptions,
  type SnapshotGuard,
} from '../src/guard/index.ts';

afterEach(() => vi.useRealTimers());

const app = (name: string, extra: Partial<GuardDef> = {}): SnapshotGuard => ({ name, run: ['node', `${name}.js`], mode: 'persistent', timeout: 1, source: 'app', ...extra });
const local = (name: string): SnapshotGuard => ({ name, run: ['node', `${name}.js`], mode: 'persistent', timeout: 1 });

/** Host giả: `answer` theo khoá guard phía host; ghi lại mọi lời gọi. */
function fakeHost(answer: (guard: string, input: GuardInput) => unknown = () => ({ decision: 'allow' }), open: () => Promise<void> = () => Promise.resolve()) {
  const asked: { guard: string; input: GuardInput }[] = [];
  const opened: { session: string; guards: readonly GuardSpec[]; cwd: string }[] = [];
  const closed: string[] = [];
  const host: GuardScriptHost = {
    open: (session, guards, env) => (opened.push({ session, guards, cwd: env.cwd }), open()),
    ask: async (_s, guard, input) => (asked.push({ guard, input }), (await answer(guard, input)) as never),
    close: (s) => (closed.push(s), Promise.resolve()),
  };
  return { host, asked, opened, closed };
}

const make = (o: Partial<SessionGuardsOptions>) =>
  createSessionGuards({ sessionId: 'S', projectId: 'P', snapshotHash: 'H', guards: [], cwd: 'D:\\wt', projectPath: 'C:\\repo', ...o });
const call = (tool = 'Read') => ({ provider: 'claude', tool, input: { file_path: 'a.ts' }, paths: ['D:\\wt\\a.ts'], readScope: 'worktree' });
const DIFF: TrustDiff = { projectId: 'P', added: [{ kind: 'guard.run', name: 'x', run: 'node x.js', file: '.aidev/guards.yaml' }], changed: [], removed: [] };

describe('kernel/guard — guard script (T-06-23)', () => {
  it('AC-06-15: guard deny → deny với đúng lý do và tên guard; guard sau không chạy; chạy theo thứ tự khai báo', async () => {
    const h = fakeHost((g) => (g.startsWith('b') ? { decision: 'deny', reason: 'x' } : { decision: 'allow' }));
    const s = make({ guards: [app('a'), app('b'), app('c')], host: h.host });
    expect(await s.prepare()).toBeNull();
    expect(await s.ask(call())).toEqual({ decision: 'deny', rule: 'guard', guard: 'b', reason: 'x' });
    expect(h.asked.map((a) => a.guard)).toEqual(['a#1', 'b#2']);
  });

  it('input gửi guard đủ trường 02 §7.3; mở một lần với cwd = worktree; mọi guard allow → pass (không bao giờ allow)', async () => {
    const h = fakeHost();
    const s = make({ guards: [app('a')], host: h.host });
    await Promise.all([s.prepare(), s.prepare()]);
    expect(await s.ask(call())).toEqual({ decision: 'pass' });
    expect(h.opened).toEqual([{ session: 'S', cwd: 'D:\\wt', guards: [{ name: 'a#1', run: ['node', 'a.js'], mode: 'persistent', timeout: 1 }] }]);
    expect(h.asked[0]?.input).toEqual({
      event: 'pre_tool', provider: 'claude', tool: 'Read', input: { file_path: 'a.ts' }, paths: ['D:\\wt\\a.ts'], cwd: 'D:\\wt', worktree: 'D:\\wt',
      sessionId: 'S', projectPath: 'C:\\repo', readScope: 'worktree',
    });
  });

  it('match.tools: chỉ guard khớp tool mới chạy; vắng / rỗng = mọi tool', async () => {
    const h = fakeHost();
    const s = make({ guards: [app('bash', { match: { tools: ['Bash'] } }), app('empty', { match: { tools: [] } }), app('any')], host: h.host });
    await s.prepare();
    await s.ask(call('Read'));
    await s.ask(call('Bash'));
    expect(h.asked.map((a) => a.guard)).toEqual(['empty#2', 'any#3', 'bash#1', 'empty#2', 'any#3']);
  });

  it.each<[string, () => unknown, RegExp]>([
    ['ném lỗi (process chết)', () => { throw new Error('process đã thoát'); }, /process đã thoát/],
    ['reject', () => Promise.reject(new Error('EPIPE')), /EPIPE/],
    ['undefined', () => undefined, /sai định dạng/],
    ['null', () => null, /sai định dạng/],
    ['chuỗi', () => 'allow', /sai định dạng/],
    ['decision lạ', () => ({ decision: 'ALLOW' }), /sai định dạng/],
    ['thiếu decision', () => ({ reason: 'ok' }), /sai định dạng/],
    ['deny không lý do', () => ({ decision: 'deny' }), /từ chối/],
  ])('AC-06-16, INV-14: host %s → deny, có tên guard', async (_n, answer, reason) => {
    const s = make({ guards: [app('g')], host: fakeHost(answer).host });
    await s.prepare();
    const d = await s.ask(call());
    expect(d).toMatchObject({ decision: 'deny', rule: 'guard', guard: 'g' });
    expect(d.decision === 'deny' && d.reason).toMatch(reason);
  });

  it('AC-06-16, INV-14: host không trả lời → deny sau timeout của guard + biên', async () => {
    vi.useFakeTimers();
    const s = make({ guards: [app('g')], host: fakeHost(() => new Promise(() => undefined)).host });
    await s.prepare();
    let d: unknown;
    void s.ask(call()).then((v) => (d = v));
    await vi.advanceTimersByTimeAsync(1_000 + GUARD_GRACE_MS - 1);
    expect(d).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(d).toMatchObject({ decision: 'deny', guard: 'g' });
  });

  it('INV-14: chưa prepare, đã close, mở lỗi, mở treo, thiếu host → mọi tool bị chặn, không hỏi guard', async () => {
    const denied = { decision: 'deny', rule: 'guard' };
    const h = fakeHost();
    const s = make({ guards: [app('g', { match: { tools: ['Bash'] } })], host: h.host });
    expect(await s.ask(call())).toMatchObject(denied);
    await s.prepare();
    s.close();
    expect(await s.ask(call())).toMatchObject(denied);
    expect(h.closed).toEqual(['S']);

    const errors: unknown[] = [];
    const bad = make({ guards: [app('g')], host: fakeHost(undefined, () => Promise.reject(new Error('không mở được'))).host, onError: (e) => errors.push(e) });
    expect(await bad.prepare()).toBeNull();
    expect(await bad.ask(call())).toMatchObject({ ...denied, reason: expect.stringContaining('không mở được') as string });
    expect(errors).toHaveLength(1);

    const none = make({ guards: [app('g')] });
    await none.prepare();
    expect(await none.ask(call())).toMatchObject(denied);

    vi.useFakeTimers();
    const hung = make({ guards: [app('g')], host: fakeHost(undefined, () => new Promise(() => undefined)).host });
    const p = hung.prepare();
    await vi.advanceTimersByTimeAsync(GUARD_GRACE_MS);
    await p;
    expect(await hung.ask(call())).toMatchObject(denied);
    expect(h.asked).toEqual([]);
  });

  it('đóng khi đang mở dở → vẫn đóng host và chặn mọi tool sau đó', async () => {
    let done = () => {};
    const h = fakeHost(undefined, () => new Promise<void>((r) => (done = r)));
    const s = make({ guards: [app('g')], host: h.host });
    const p = s.prepare();
    s.close();
    done();
    await p;
    expect(h.closed).toEqual(['S']);
    expect(await s.ask(call())).toMatchObject({ decision: 'deny' });
  });

  it('snapshot không ghi guard (null): dùng guard cấp app hiện hành; không đọc được → chặn mọi tool; [] → không có guard', async () => {
    const h = fakeHost(() => ({ decision: 'deny', reason: 'x' }));
    const s = make({ guards: null, appGuards: () => [local('a')], host: h.host });
    await s.prepare();
    expect(await s.ask(call())).toMatchObject({ decision: 'deny', guard: 'a' });
    for (const appGuards of [undefined, () => { throw new Error('settings hỏng'); }]) {
      const n = make({ guards: null, appGuards, host: h.host });
      await n.prepare();
      expect(await n.ask(call())).toMatchObject({ decision: 'deny', rule: 'guard' });
    }
    const empty = make({ guards: [], appGuards: () => [local('a')] });
    await empty.prepare();
    expect(await empty.ask(call())).toEqual({ decision: 'pass' });
  });

  it('INV-21: guard `.aidev/` chưa tin cậy → trả diff, KHÔNG guard nào được mở (kể cả cấp app), mọi tool bị chặn', async () => {
    const h = fakeHost();
    const seen: unknown[] = [];
    const s = make({ guards: [app('a'), local('x')], host: h.host, trust: (r) => (seen.push(r), DIFF) });
    expect(await s.prepare()).toEqual(DIFF);
    expect(s.untrusted()).toEqual(DIFF);
    expect(h.opened).toEqual([]);
    expect(await s.ask(call())).toMatchObject({ decision: 'deny' });
    expect(seen).toEqual([{ snapshotHash: 'H', projectId: 'P', guards: [local('x')] }]);
  });

  it('INV-21: đã tin cậy → mở; chưa nối kiểm tin cậy / kiểm ném lỗi → không mở, chặn mọi tool; chỉ guard app → không cần tin cậy', async () => {
    const ok = fakeHost();
    const s = make({ guards: [local('x')], host: ok.host, trust: () => null });
    await s.prepare();
    expect(await s.ask(call())).toEqual({ decision: 'pass' });
    for (const trust of [undefined, () => { throw new Error('hỏng'); }]) {
      const h = fakeHost();
      const n = make({ guards: [local('x')], host: h.host, trust });
      expect(await n.prepare()).toBeNull();
      expect(h.opened).toEqual([]);
      expect(await n.ask(call())).toMatchObject({ decision: 'deny' });
    }
    const only = make({ guards: [app('a')], host: ok.host });
    await only.prepare();
    expect(await only.ask(call())).toEqual({ decision: 'pass' });
  });

  it('guard `.aidev/` trùng tên guard cấp app không thay được guard cấp app: hai khoá riêng, cả hai đều chạy', async () => {
    const h = fakeHost((g) => (g === 'dup#1' ? { decision: 'deny', reason: 'app chặn' } : { decision: 'allow' }));
    const s = make({ guards: [app('dup'), local('dup')], host: h.host, trust: () => null });
    await s.prepare();
    expect(new Set(h.opened[0]?.guards.map((g) => g.name)).size).toBe(2);
    expect(await s.ask(call())).toMatchObject({ decision: 'deny', guard: 'dup', reason: 'app chặn' });
  });

  it('lý do deny bị cắt ≤ 2000 ký tự (trần payload tool_blocked) và che khoá', async () => {
    const key = `sk-ant-api03-${'A'.repeat(40)}`;
    const s = make({ guards: [app('g')], host: fakeHost(() => ({ decision: 'deny', reason: `${key} ${'x '.repeat(3000)}` })).host });
    await s.prepare();
    const d = await s.ask(call());
    if (d.decision !== 'deny') throw new Error('phải deny');
    expect(d.reason.length).toBeLessThanOrEqual(2000);
    expect(d.reason).not.toContain(key);
  });
});

describe('kernel/guard — createToolGuard gọi bước 4 (T-06-23)', () => {
  const host: GuardHost = { home: 'C:\\Users\\dev', appData: 'C:\\Users\\dev\\AppData\\Roaming', realpath: (p) => p };
  const base = { profile: 'read-only' as const, worktree: 'D:\\wt', aidevHome: 'C:\\h', host };

  it('bước 1–3 deny → không gọi guard script; qua → gọi với đường dẫn đã resolve, kết quả của bước 4 là kết quả cuối', async () => {
    const paths: (readonly string[])[] = [];
    const g = createToolGuard({ ...base, scripts: (_c, p) => (paths.push(p), Promise.resolve({ decision: 'deny', rule: 'guard', reason: 'x', guard: 'g' })) });
    expect(await g({ tool: 'Read', input: { file_path: 'C:\\khac\\a' } })).toMatchObject({ rule: 'readScope' });
    expect(await g({ tool: 'Write', input: { file_path: 'a' } })).toMatchObject({ rule: 'profile' });
    expect(paths).toEqual([]);
    expect(await g({ tool: 'Read', input: { file_path: 'src/a.ts' } })).toEqual({ decision: 'deny', rule: 'guard', reason: 'x', guard: 'g' });
    expect(paths).toEqual([['D:\\wt\\src\\a.ts']]);
  });

  it('INV-14: bước 4 ném lỗi → deny', async () => {
    const g = createToolGuard({ ...base, scripts: () => Promise.reject(new Error('hỏng')) });
    expect(await g({ tool: 'Read', input: { file_path: 'a' } })).toMatchObject({ decision: 'deny' });
  });
});
