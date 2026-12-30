// T-06-57 (F06 R5b, AC-06-39): bước `agent` gọi dự phòng khi nào, và yêu cầu gửi cho agent mới. Chọn agent nào: kernel/test/runner-fallback.
import { AgentStepSchema, type AgentChoice } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { agentStep, type AgentStepConfig, runTurnWithRetry } from '../src/index.ts';

const AGENT: AgentChoice = { provider: 'claude', model: 'opus' };
const OTHER: AgentChoice = { provider: 'codex', model: 'gpt' };
const OK: AgentTurnResult = { ok: true, finalText: 'xong', sdkSessionId: 'sdk-1', agent: OTHER };
const err = (code: Extract<AgentTurnResult, { ok: false }>['code'], retryAfterMs?: number): AgentTurnResult => ({
  ok: false, code, message: code, agent: AGENT, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
});

/** `chain`: số lần `fallback` còn chuyển được. `states`: trạng thái worktree theo từng lần đọc (lần cuối dùng lại). */
function ctx(results: AgentTurnResult[], o: { chain?: number; with?: object; loop?: boolean; states?: Record<string, string>[]; abortOnFallback?: boolean; noImage?: boolean } = {}) {
  const step = AgentStepSchema.parse({ id: 's', uses: 'agent', ...(o.loop ? { loop: 'input' } : {}), with: { role: 'planner', profile: o.loop ? 'chat' : 'read-only', prompt: 'việc', ...o.with } });
  const calls: AgentTurnRequest[] = [];
  const asked: string[] = [];
  const sleeps: number[] = [];
  const states = [...(o.states ?? [])];
  const ac = new AbortController();
  let left = o.chain ?? 1;
  const c = {
    ...NO_GATEWAYS, config: step.with, step, project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start',
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: null }, turn: { index: 1, input: null },
    ...(o.states ? { workspace: { fileStates: () => Promise.resolve(states.length > 1 ? states.shift() : states[0]) } } : {}),
    agents: {
      run: (req: AgentTurnRequest) => (calls.push(req), Promise.resolve(results.shift() ?? OK)),
      noteRateLimited: () => {},
      fallback: (role: string, reason: string, images?: boolean) => {
        asked.push(`${role}:${reason}${images ? ':ảnh' : ''}`);
        if (o.noImage) return Promise.resolve('no_image');
        if (o.abortOnFallback) ac.abort('cancel');
        return Promise.resolve(left-- > 0 ? OTHER : null);
      },
    },
    signal: ac.signal,
    sleep: (ms: number) => (sleeps.push(ms), Promise.resolve()),
  } as unknown as StepContext<AgentStepConfig>;
  return { c, calls, asked, sleeps };
}

describe('steps/agent — dự phòng lúc chạy (T-06-57)', () => {
  it('AC-06-39: quota hoặc model_unavailable → chuyển agent rồi chạy lại lượt; bước qua', async () => {
    for (const code of ['quota', 'model_unavailable'] as const) {
      const t = ctx([err(code)]);
      expect((await agentStep.run(t.c)).status).toBe('passed');
      expect([t.asked, t.calls.length, t.sleeps]).toEqual([[`planner:${code}`], 2, []]);
      expect(t.calls[1]?.prompt).toBe(t.calls[0]?.prompt);
    }
  });

  it('02 §5: chờ giới hạn tốc độ quá 10 phút → như quota, chuyển agent; agent mới có lượt thử lại riêng', async () => {
    const t = ctx([err('transient'), err('transient'), err('rate_limited', 11 * 60_000), err('transient'), err('transient')]);
    expect((await agentStep.run(t.c)).status).toBe('passed');
    expect(t.asked).toEqual(['planner:quota']);
    expect(t.sleeps).toEqual([10_000, 30_000, 10_000, 30_000]);
  });

  it('02 §7.2: hết chuỗi → failed với lý do của lượt cuối; mã lỗi khác không chuyển', async () => {
    const t = ctx([err('quota'), err('model_unavailable')]);
    expect(await agentStep.run(t.c)).toMatchObject({ status: 'failed', reason: 'agent_model_unavailable' });
    expect(t.asked).toHaveLength(2);
    for (const code of ['auth', 'internal', 'timeout', 'max_turns', 'budget_exceeded'] as const) {
      const other = ctx([err(code)]);
      expect((await agentStep.run(other.c)).status).toBe('failed');
      expect(other.asked).toEqual([]);
    }
  });

  it('F18 R11: lượt có ảnh → báo cho phần chọn dự phòng biết, agent mới nhận đủ ảnh; không có ảnh thì không báo', async () => {
    const attachments = [{ kind: 'image' as const, path: 'C:\\anh\\1.png', mediaType: 'image/png' as const }];
    const req: AgentTurnRequest = { role: 'planner', profile: 'read-only', prompt: 'p', maxTurns: 5, timeoutMin: 1, continueSession: false };
    const t = ctx([err('quota')]);
    expect((await runTurnWithRetry(t.c, { ...req, attachments })).ok).toBe(true);
    expect([t.asked, t.calls.map((c) => c.attachments)]).toEqual([['planner:quota:ảnh'], [attachments, attachments]]);
    const plain = ctx([err('quota')]);
    await runTurnWithRetry(plain.c, { ...req, attachments: [] });
    expect(plain.asked).toEqual(['planner:quota']);
  });

  it('F18 R11: chỉ còn model không nhận ảnh → giữ mã lỗi, câu lỗi nói rõ là do ảnh', async () => {
    const t = ctx([err('quota')], { noImage: true });
    const res = await runTurnWithRetry(t.c, { role: 'planner', profile: 'read-only', prompt: 'p', maxTurns: 5, timeoutMin: 1, continueSession: false, attachments: [{ kind: 'image', path: 'x', mediaType: 'image/png' }] });
    expect(res).toMatchObject({ ok: false, code: 'quota', message: 'quota — các model dự phòng còn lại không nhận ảnh' });
    expect(t.calls).toHaveLength(1);
  });

  it('F04 R9b: chat không tự chuyển agent', async () => {
    const t = ctx([err('quota')], { loop: true });
    expect(await agentStep.run(t.c)).toMatchObject({ status: 'failed', reason: 'agent_quota' });
    expect(t.asked).toEqual([]);
  });

  it('bị dừng trong lúc chuyển → không chạy thêm lượt', async () => {
    const t = ctx([err('quota')], { abortOnFallback: true });
    await agentStep.run(t.c);
    expect(t.calls).toHaveLength(1);
  });

  it('F06 R15: agent mới không tiếp phiên cũ, nhận đủ đề bài; tin người dùng và event bàn giao không ghi lại', async () => {
    const t = ctx([err('quota')]);
    await runTurnWithRetry(t.c, {
      role: 'planner', profile: 'read-only', prompt: 'ngắn', freshPrompt: 'đủ', resumeSessionId: 'sdk-0', userText: 'u',
      handoff: { fromSdkSession: 'sdk-0', reason: 'context_full' }, maxTurns: 1, timeoutMin: 1, continueSession: false, persistSession: true,
    });
    expect(t.calls[1]).toEqual({ role: 'planner', profile: 'read-only', prompt: 'đủ', maxTurns: 1, timeoutMin: 1, continueSession: false, persistSession: true });
  });

  it('AC-06-39: agent trước đã sửa file → agent mới nhận danh sách file sau đề bài; không sửa thêm vẫn qua, filesChanged có file đó', async () => {
    const write = { role: 'implementer', profile: 'workspace-write' };
    const t = ctx([err('quota')], { with: write, states: [{ 'cu.ts': '1' }, { 'cu.ts': '1', 'src/a.ts': '2' }] });
    expect(await agentStep.run(t.c)).toMatchObject({ status: 'passed', output: { filesChanged: ['src/a.ts'] } });
    const [first, second] = t.calls.map((x) => x.prompt);
    expect(second?.startsWith(`${first}\n\nLần chạy trước của bước này bị dừng khi chưa xong.`)).toBe(true);
    expect(second).toContain('src/a.ts');
    expect(second).not.toContain('cu.ts');
    // Chưa sửa gì → đề bài nguyên như cũ, và không ai sửa file thì bước vẫn `no_changes`.
    const clean = ctx([err('quota')], { with: write, states: [{}] });
    expect(await agentStep.run(clean.c)).toMatchObject({ status: 'failed', reason: 'no_changes' });
    expect(clean.calls[1]?.prompt).toBe(clean.calls[0]?.prompt);
  });
});
