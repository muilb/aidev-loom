// T-07-11 (F07 R6): lõi hỏi `FindingsPort.stuck` trước khi nhảy lùi từ bước `review`; kẹt → step `stuck`, session dừng, chạy tiếp được.
import { WorkflowSchema, type Finding, type SessionDetail, type StepResult, type StepRunReason } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FindingsPort, StepContext, StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const f: Finding = { file: 'a.ts', line: 3, severity: 'major', message: 'thiếu kiểm null', source: 'review' };
const failed = (reason: StepRunReason = 'step_failed'): StepResult => ({ status: 'failed', reason, findings: [f] }) as StepResult;

function script(id: string, results: Record<string, StepResult[]>, seen: StepContext[]): StepType {
  return {
    id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: (ctx) => (seen.push(ctx), Promise.resolve(results[ctx.step.id]?.shift() ?? { status: 'passed', output: {} })),
  };
}

type OnFail = 'stop' | 'continue' | { goto: string; max_attempts: number; feedback: 'findings' };
const GOTO: OnFail = { goto: 'code', max_attempts: 5, feedback: 'findings' };

async function run(o: { results: StepResult[]; stuck: () => boolean; onFail?: OnFail; uses?: string }) {
  const seen: StepContext[] = [];
  const stuck = vi.fn(o.stuck);
  const port: FindingsPort = { applyFindings: () => () => 'ok', selectFeedback: () => () => 'ok', accepted: () => false, stuck, feedback: () => [f] };
  const wf = WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
    steps: [{ id: 'code', uses: 'test.script' }, { id: 'review', uses: o.uses ?? 'review', on_fail: o.onFail ?? GOTO }, { id: 'after', uses: 'test.script' }],
  });
  const results = { review: o.results };
  h = chatHarness({ workflows: [wf], extraSteps: [script('test.script', results, seen), script('review', results, seen)], findings: port });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  const runs = () => h?.db.prepare('SELECT step_id AS step, state, reason FROM step_runs WHERE session_id = ? ORDER BY id').all<{ step: string; state: string; reason: string | null }>(session.id)
    .map((r) => [r.step, r.reason ?? r.state]) ?? [];
  const count = () => h?.db.prepare('SELECT count FROM loop_counters').get<{ count: number }>()?.count ?? 0;
  return { id: session.id, seen, stuck, runs, count };
}

describe('runner — dừng khi kẹt (T-07-11, F07 R6)', () => {
  it('AC-07-05: lần trượt thứ hai kẹt → step stuck, không quay về code, không tăng số lần sửa, session failed và chạy tiếp được', async () => {
    const answers = [false, true];
    const r = await run({ results: [failed(), failed()], stuck: () => answers.shift() ?? false });
    expect(r.runs()).toEqual([['code', 'passed'], ['review', 'step_failed'], ['code', 'passed'], ['review', 'stuck']]);
    expect(r.count()).toBe(1);
    expect(h?.row(r.id)).toMatchObject({ state: 'failed', resumable: 1 });
    const last = h?.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'session_state' ORDER BY id DESC LIMIT 1").get<{ p: string }>();
    expect(last?.p).toContain('"stepReason":"stuck"');
  });

  it('sau khi kẹt: chạy tiếp từ code → code vẫn nhận các finding còn mở; review đạt thì đi tiếp', async () => {
    const answers = [false, true];
    const r = await run({ results: [failed(), failed()], stuck: () => answers.shift() ?? false });
    r.seen.length = 0;
    await h?.call('session.resume', { sessionId: r.id, fromStepId: 'code' });
    await h?.settle();
    expect(r.seen.map((c) => c.step.id)).toEqual(['code', 'review', 'after']);
    expect(r.seen[0]).toMatchObject({ cause: 'resume', feedback: [f] });
    expect(h?.row(r.id).state).toBe('succeeded');
  });

  it('sau khi kẹt: chạy lại review mà không còn kẹt → quay về code như thường', async () => {
    const answers = [false, true, false];
    const r = await run({ results: [failed(), failed(), failed()], stuck: () => answers.shift() ?? false });
    await h?.call('session.resume', { sessionId: r.id });
    await h?.settle();
    expect(r.runs().slice(4)).toEqual([['review', 'step_failed'], ['code', 'passed'], ['review', 'passed'], ['after', 'passed']]);
  });

  it.each([
    ['bước không phải review (check lặp lại cùng lỗi vẫn dùng hết số lần sửa)', { uses: 'test.script' }],
    ['on_fail: stop', { onFail: 'stop' as const }],
    ['on_fail: continue', { onFail: 'continue' as const }],
    ['review không cho ra kết quả', { results: [failed('review_invalid')] }],
  ])('không hỏi kẹt: %s', async (_name, o) => {
    const r = await run({ results: [failed()], stuck: () => true, ...o });
    expect(r.stuck).not.toHaveBeenCalled();
    expect(r.runs().some(([, why]) => why === 'stuck')).toBe(false);
  });
});
