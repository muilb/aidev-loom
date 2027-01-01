// T-07-34 (F07 R3b): bước báo `cutOff` → chạy lại chính bước đó, chung lượt với `on_fail.goto`, hết lượt thì dừng.
import { type CutOff, WorkflowSchema, type Finding, type SessionDetail, type StepResult } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { FindingsPort, StepContext, StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const f: Finding = { file: 'a.ts', line: 3, severity: 'major', message: 'thiếu kiểm null', source: 'review' };
const failed: StepResult = { status: 'failed', reason: 'step_failed', findings: [f] };
const cut = (cutOff: CutOff): StepResult => ({ status: 'failed', reason: 'step_failed', findings: [], cutOff });
const lost = cut('timeout');
const ok: StepResult = { status: 'passed', output: {} };

function script(id: string, results: Record<string, StepResult[]>, seen: StepContext[]): StepType {
  return {
    id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: (ctx) => (seen.push(ctx), Promise.resolve(results[ctx.step.id]?.shift() ?? { status: 'passed', output: {} })),
  };
}

type OnFail = 'stop' | 'continue' | { goto: string; max_attempts: number; feedback: 'findings' };
const goto = (max_attempts: number): OnFail => ({ goto: 'code', max_attempts, feedback: 'findings' });

async function run(o: { results: StepResult[]; onFail: OnFail }) {
  const seen: StepContext[] = [];
  const port: FindingsPort = { applyFindings: () => () => 'ok', selectFeedback: () => () => 'ok', accepted: () => false, stuck: () => false, feedback: () => [f] };
  const wf = WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
    steps: [{ id: 'code', uses: 'test.script' }, { id: 'review', uses: 'review', on_fail: o.onFail }, { id: 'after', uses: 'test.script' }],
  });
  const results = { review: o.results };
  h = chatHarness({ workflows: [wf], extraSteps: [script('test.script', results, seen), script('review', results, seen)], findings: port });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  const runs = () => h?.db.prepare('SELECT step_id AS step, iteration, cause FROM step_runs WHERE session_id = ? ORDER BY id').all<{ step: string; iteration: number; cause: string }>(session.id)
    .map((r) => `${r.step} vòng ${r.iteration} ${r.cause}`) ?? [];
  const count = () => h?.db.prepare('SELECT count FROM loop_counters').get<{ count: number }>()?.count ?? 0;
  return { id: session.id, runs, count };
}

describe('runner — bước không cho ra kết quả thì chạy lại chính nó (T-07-34, F07 R3b)', () => {
  it('hết lượt → dừng, chạy tiếp được; chạy tiếp không đếm lại từ đầu (INV-18)', async () => {
    const r = await run({ results: [lost, lost, lost, lost, ok], onFail: goto(2) });
    expect(r.runs()).toEqual(['code vòng 1 start', 'review vòng 1 start', 'review vòng 1 retry_transient', 'review vòng 1 retry_transient']);
    expect([r.count(), h?.row(r.id).state, h?.row(r.id).resumable]).toEqual([2, 'failed', 1]);
    await h?.call('session.resume', { sessionId: r.id });
    await h?.settle();
    expect([r.runs().length, r.runs().at(-1), r.count(), h?.row(r.id).state]).toEqual([5, 'review vòng 1 resume', 2, 'failed']);
  });

  it('chung lượt với các lần quay về sửa', async () => {
    const r = await run({ results: [failed, lost, failed, ok], onFail: goto(2) });
    expect(r.runs()).toEqual(['code vòng 1 start', 'review vòng 1 start', 'code vòng 2 goto', 'review vòng 2 start', 'review vòng 2 retry_transient']);
    expect(h?.row(r.id).state).toBe('failed');
  });

  const next = ['after vòng 1 start'];
  it.each<[OnFail, CutOff, string, string[]]>([
    ['stop', 'timeout', 'failed', []], ['stop', 'network', 'failed', []], ['stop', 'died', 'failed', []],
    ['continue', 'timeout', 'succeeded', next], ['continue', 'network', 'succeeded', next], ['continue', 'died', 'failed', []],
  ])('AC-07-28: `on_fail: %s`, %s → không tự chạy lại; AI chết thì `continue` cũng dừng', async (onFail, why, state, next) => {
    const r = await run({ results: [cut(why), ok], onFail });
    expect([h?.row(r.id).state, r.runs().slice(2), r.count()]).toEqual([state, next, 0]);
  });
});
