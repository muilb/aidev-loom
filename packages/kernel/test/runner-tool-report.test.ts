// T-15-12 (F15 R31, R47): lõi báo tool call đã chạy xong cho cổng đo, và đưa `usage.memory` vào `SessionDetail`.
import { type AgentEvent, EMPTY_MEMORY_USAGE, type SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecutedToolCall } from '../src/session/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

const CWD = 'C:/repo/web-shop';
const call = (id: string, name: string, input: unknown): AgentEvent => ({ type: 'tool_call', id, name, input });
const result = (id: string, summary: string, ok = true): AgentEvent => ({ type: 'tool_result', id, ok, summary });
const boot = () => chatHarness({ projects: [{ id: PROJECT_ID, name: 'web-shop', path: CWD }] });

describe('kernel/runner — báo tool call đã chạy xong (T-15-12)', () => {
  it('F15 R31: báo đúng một lần cho mỗi lần chạy không lỗi, ghép theo id; lần lỗi, bị chặn, chưa có kết quả hay không có lời gọi thì không', async () => {
    ch = boot();
    const seen: [Record<string, unknown>, ExecutedToolCall][] = [];
    const errors: unknown[] = [];
    ch.rt.onError = (e) => void errors.push(e);
    ch.rt.onToolDone = (at, c) => void seen.push([{ ...at }, c]);
    ch.fake.push(() => [
      call('t1', 'Read', { file_path: 'a.md' }), call('t2', 'Grep', { pattern: 'x' }),
      result('t2', 'Found 1 file'), result('t1', '1 a'), result('t1', 'lặp lại'),
      call('t3', 'Read', { file_path: 'loi.md' }), result('t3', 'không có file', false),
      call('t4', 'Read', { file_path: '.env' }), { type: 'tool_blocked', id: 't4', name: 'Read', rule: 'sensitive', reason: 'cấm' },
      result('t5', 'không rõ lời gọi'), call('t6', 'Read', { file_path: 'do-dang.md' }),
      ...reply('xong'),
    ]);
    const s = await ch.create('đọc', { projectId: PROJECT_ID });
    await ch.settle();
    const run = ch.db.prepare('SELECT id FROM step_runs WHERE session_id = ?').get<{ id: string }>(s.id)?.id;
    const at = { sessionId: s.id, stepRunId: run, projectId: PROJECT_ID };
    expect(seen).toEqual([
      [at, { tool: 'Grep', input: { pattern: 'x' }, cwd: CWD, summary: 'Found 1 file' }],
      [at, { tool: 'Read', input: { file_path: 'a.md' }, cwd: CWD, summary: '1 a' }],
    ]);
    expect(errors).toEqual([]);
  });

  it('cổng đo ném lỗi → ghi log, lượt vẫn xong; session không project → không báo', async () => {
    ch = boot();
    const errors: unknown[] = [];
    ch.rt.onError = (e) => void errors.push(e);
    const done = vi.fn(() => { throw new Error('đo hỏng'); });
    ch.rt.onToolDone = done;
    const turn = () => [call('t1', 'Read', { file_path: 'a.md' }), result('t1', '1 a'), ...reply('xong')];
    ch.fake.push(turn, turn);
    await ch.create('không project');
    await ch.settle();
    expect([done.mock.calls.length, errors]).toEqual([0, []]);
    const s = await ch.create('có project', { projectId: PROJECT_ID });
    await ch.settle();
    expect(errors.map(String)).toEqual(['Error: đo hỏng']);
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', usage: { turns: 1 } });
  });

  it('F15 R47: `SessionDetail.usage.memory` lấy từ cổng, cả ở session.get và ở topic của session; chưa nối cổng → không có; không ghi vào usage_json', async () => {
    ch = boot();
    const s = await ch.create('a');
    await ch.settle();
    const get = async () => (await ch.call<SessionDetail>('session.get', { sessionId: s.id })).usage;
    expect(await get()).not.toHaveProperty('memory');
    const memory = { ...EMPTY_MEMORY_USAGE, injectTokensEst: 120, readTokensEst: 30, decisionCalls: 1, decisionTokens: 9 };
    ch.rt.memoryUsage = (id) => (id === s.id ? memory : EMPTY_MEMORY_USAGE);
    expect((await get()).memory).toEqual(memory);
    expect((await get()).tokens).toBe(110);
    ch.published.length = 0;
    await ch.submit(s.id, 'b');
    await ch.settle();
    expect(JSON.stringify(ch.published.filter((p) => p.topic === `session:${s.id}`))).toContain('"injectTokensEst":120');
    expect(ch.row(s.id).usage).not.toHaveProperty('memory');
  });
});

it('INV-12: provider không tự che lý do chặn → event tool_blocked vẫn che khoá', async () => {
  ch = boot();
  // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
  const reason = `không được chạy với ghp_${'a1B2'.repeat(9)}`;
  ch.fake.push(() => [call('t1', 'Bash', { command: 'x' }), { type: 'tool_blocked', id: 't1', name: 'Bash', rule: 'guard', reason }, ...reply('xong')]);
  await ch.create('chạy');
  await ch.settle();
  expect(ch.committed.find((e) => e.type === 'tool_blocked')?.payload).toMatchObject({ tool: 'Bash', reason: 'không được chạy với [REDACTED]' });
});
