// Tự kiểm testkit: bất biến phải BẮT được provider vi phạm contract.
import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentProvider } from '@aidev/contracts';
import { assertTurnInvariants, defaultSanitizeContext, hydrate, parseJsonl, realMode, recordMode, replay, runTurn, sanitize, toJsonl, totalUsage } from '../src/index.ts';

const usage: AgentEvent = { type: 'usage', scope: 'call', input: 10, output: 2, cacheRead: 5, cacheWrite: 0 };
const done: AgentEvent = { type: 'done', sdkSessionId: 's', finalText: '' };

describe('provider-testkit — assertTurnInvariants', () => {
  it('chấp nhận lượt đúng', () => {
    expect(() => assertTurnInvariants([usage, done])).not.toThrow();
  });

  it.each<[string, AgentEvent[], RegExp]>([
    ['rỗng', [], /không phát/],
    ['thiếu usage', [done], /usage/],
    ['hai kết thúc', [usage, done, done], /đúng 1/],
    ['kết thúc không ở cuối', [done, usage], /đứng cuối/],
    ['cache > input', [{ ...usage, cacheRead: 99 } as AgentEvent, done], /cache/],
    ['tool_result mồ côi', [{ type: 'tool_result', id: 'x', ok: true, summary: '' }, usage, done], /tool_call/],
    ['retryable sai', [usage, { type: 'error', code: 'auth', message: '', retryable: true }], /retryable/],
    ['sai schema', [usage, { type: 'error', code: 'nope', message: '', retryable: false } as unknown as AgentEvent], /schema/],
  ])('bắt lỗi: %s', (_n, events, re) => {
    expect(() => assertTurnInvariants(events)).toThrow(re);
  });

  it('bắt secret lọt', () => {
    expect(() => assertTurnInvariants([{ type: 'text', text: 'k=SEKRET' }, usage, done], 'SEKRET')).toThrow(/secret/);
  });

  it('totalUsage cộng mọi event usage', () => {
    expect(totalUsage([usage, usage, done])).toEqual({ input: 20, output: 4, cacheRead: 10, cacheWrite: 0 });
  });
});

describe('provider-testkit — runTurn', () => {
  it('lưới an toàn: provider treo → lỗi', async () => {
    const stuck: AgentProvider = {
      manifest: undefined as never,
      listModels: () => Promise.resolve([]),
      authStatus: () => Promise.resolve({ state: 'ok' }),
      async *run() {
        yield usage;
        await new Promise(() => undefined);
      },
    };
    await expect(runTurn(stuck, { cwd: '.', prompt: '', model: 'm', profile: 'none', limits: { maxTurns: 1, timeoutMin: 1 } }, { guardMs: 50 })).rejects.toThrow(/không kết thúc/);
  });
});

describe('provider-testkit — fixture', () => {
  it('sanitize thay đường dẫn máy / user bằng placeholder; hydrate làm ngược lại', () => {
    const cwd = 'C:\\Work\\repo';
    const ctx = { replace: [[cwd, '<CWD>'], ['alice', '<USER>']] as const };
    const raw = { cwd, file: 'C:/Work/repo/a.ts', note: 'by Alice', esc: 'C:\\\\Work\\\\repo', [`k-${'alice'}`]: 1 };
    const s = sanitize(raw, ctx);
    expect(s).toEqual({ cwd: '<CWD>', file: '<CWD>/a.ts', note: 'by <USER>', esc: '<CWD>', 'k-<USER>': 1 });
    expect(hydrate(s, { '<CWD>': '/tmp/x' })).toMatchObject({ cwd: '/tmp/x', file: '/tmp/x/a.ts' });
    expect(defaultSanitizeContext(cwd).replace[0]).toEqual([cwd, '<CWD>']);
  });

  it('jsonl khứ hồi; replay phát lần lượt, hang chờ abort', async () => {
    const items = parseJsonl<{ n: number }>(toJsonl([{ n: 1 }, { n: 2 }]) + '\r\n');
    const seen: number[] = [];
    for await (const i of replay(items)) seen.push(i.n);
    expect(seen).toEqual([1, 2]);

    const ac = new AbortController();
    const it = replay(items, { signal: ac.signal, hang: true });
    await it.next();
    await it.next();
    const pending = it.next();
    ac.abort();
    await expect(pending).rejects.toThrow(/aborted/);
    await expect(replay(items, { signal: ac.signal }).next()).rejects.toThrow(/aborted/);
  });

  it('realMode / recordMode chỉ bật bằng biến môi trường', () => {
    expect(realMode({})).toBe(false);
    expect(realMode({ AIDEV_REAL: '1' })).toBe(true);
    expect(recordMode({ AIDEV_RECORD: '1' })).toBe(false);
    expect(recordMode({ AIDEV_REAL: '1', AIDEV_RECORD: '1' })).toBe(true);
  });
});
