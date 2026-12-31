// T-06-12: lõi gọi `FindingsPort` cho `on_fail.feedback: findings` (02 §3.7, INV-18): ghi `step_run_feedback` cùng
// transaction với quyết định goto; bước đích nhận `ctx.feedback` đọc lại lúc chạy. Bản cài thật ở `service-review`.
import { WorkflowSchema, type Finding, type SessionDetail, type StepResult, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { FindingsPort, StepContext, StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

function scriptStep(results: Record<string, StepResult[]>, seen: StepContext[]): StepType {
  return {
    id: 'test.script',
    parseConfig: (raw) => raw ?? {},
    defaults: { timeoutMin: 1, resumable: false, writes: false },
    run(ctx) {
      seen.push(ctx);
      return Promise.resolve(results[ctx.step.id]?.shift() ?? { status: 'passed', output: {} });
    },
  };
}

const f: Finding = { file: 'a.ts', line: 3, severity: 'major', message: 'thiếu kiểm null', source: 'review' };
const stored: Finding = { ...f, id: '01JF00000000000000000000F1', state: 'open' };

function loop(feedback: 'findings' | 'none'): Workflow {
  return WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
    steps: [{ id: 'code', uses: 'test.script' }, { id: 'review', uses: 'test.script', on_fail: { goto: 'code', max_attempts: 3, feedback } }],
  });
}

/** Port giả: ghi lại lời gọi; `selectFeedback` kiểm phần ghi chạy trong transaction của quyết định goto. */
function fakePort(log: string[]): FindingsPort {
  const selected = new Set<string>();
  return {
    applyFindings: () => () => 'ok',
    selectFeedback: (from, stepRunId) => (db) => {
      const target = db.prepare('SELECT state, cause, cause_step_run_id AS c FROM step_runs WHERE id = ?').get<{ state: string; cause: string; c: string }>(stepRunId);
      const counter = db.prepare('SELECT count FROM loop_counters WHERE from_step_id = ?').get<{ count: number }>('review')?.count;
      log.push(`select ${from.stepId}→${target?.cause}:${target?.state} cause=${target?.c === from.id} counter=${counter}`);
      selected.add(stepRunId);
      return 'ok';
    },
    accepted: () => false, stuck: () => false,
    feedback: (stepRunId) => (selected.has(stepRunId) ? [stored] : []),
  };
}

async function run(wf: Workflow, results: Record<string, StepResult[]>, seen: StepContext[], port: FindingsPort) {
  h = chatHarness({ workflows: [wf], extraSteps: [scriptStep(results, seen)], findings: port });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  return session.id;
}

describe('runner — feedback từ finding (T-06-12)', () => {
  it('INV-18: feedback findings → step_run_feedback ghi cùng transaction với goto (sau loop_counters); bước đích nhận ctx.feedback', async () => {
    const log: string[] = [];
    const seen: StepContext[] = [];
    const id = await run(loop('findings'), { review: [{ status: 'failed', reason: 'step_failed', findings: [f] }] }, seen, fakePort(log));
    expect(h?.row(id).state).toBe('succeeded');
    expect(log).toEqual(['select review→goto:running cause=true counter=1']);
    expect(seen.map((c) => [c.step.id, c.cause, c.feedback ?? null])).toEqual([
      ['code', 'start', null], ['review', 'start', null], ['code', 'goto', [stored]], ['review', 'start', null],
    ]);
  });

  it('INV-18: bước đích sau goto trượt rồi resume → step run resume vẫn nhận feedback của lần goto', async () => {
    const log: string[] = [];
    const seen: StepContext[] = [];
    const results: Record<string, StepResult[]> = {
      code: [{ status: 'passed', output: {} }, { status: 'failed', reason: 'budget_exceeded', findings: [] }],
      review: [{ status: 'failed', reason: 'step_failed', findings: [f] }],
    };
    const id = await run(loop('findings'), results, seen, fakePort(log));
    expect(h?.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded', resumable: 1 });
    await h?.call('session.resume', { sessionId: id });
    await h?.settle();
    expect(h?.row(id).state).toBe('succeeded');
    expect(seen.map((c) => [c.step.id, c.cause, c.feedback ?? null])).toEqual([
      ['code', 'start', null], ['review', 'start', null], ['code', 'goto', [stored]], ['code', 'resume', [stored]], ['review', 'start', null],
    ]);
  });

  it('feedback: none → không ghi step_run_feedback, bước đích không có ctx.feedback', async () => {
    const log: string[] = [];
    const seen: StepContext[] = [];
    await run(loop('none'), { review: [{ status: 'failed', reason: 'step_failed', findings: [f] }] }, seen, fakePort(log));
    expect(log).toEqual([]);
    expect(seen.every((c) => c.feedback === undefined)).toBe(true);
  });

  it('F08 R2: coveredSources của bước đi vào phạm vi applyFindings; bước không chạy đủ vẫn là partial', async () => {
    const scopes: unknown[] = [];
    const port: FindingsPort = { ...fakePort([]), applyFindings: (_sr, _f, scope) => (scopes.push(scope), () => 'ok') };
    const lint: Finding = { ...f, source: 'check:lint' };
    const results: Record<string, StepResult[]> = {
      code: [{ status: 'passed', output: {}, coveredSources: ['check:lint', 'check:test'] }, { status: 'passed', output: {} }],
      review: [{ status: 'failed', reason: 'step_failed', findings: [lint], coveredSources: ['check:lint'] }, { status: 'failed', reason: 'env_error', findings: [], coveredSources: ['check:lint'] }],
    };
    await run(loop('none'), results, [], port);
    expect(scopes).toEqual([{ covered: ['check:lint', 'check:test'] }, { covered: ['check:lint'] }, 'full', 'partial']);
  });

  it('F06 R20: finding bước chưa được xem đi vào phạm vi applyFindings; bước không chạy đủ vẫn là partial', async () => {
    const scopes: unknown[] = [];
    const port: FindingsPort = { ...fakePort([]), accepted: () => true, applyFindings: (_sr, _f, scope) => (scopes.push(scope), () => 'ok') };
    const results: Record<string, StepResult[]> = {
      code: [{ status: 'passed', output: {}, unseenFindings: ['F1'] }, { status: 'passed', output: {}, unseenFindings: [] }],
      review: [{ status: 'failed', reason: 'step_failed', findings: [f], unseenFindings: ['F2'] }, { status: 'failed', reason: 'env_error', findings: [], unseenFindings: ['F2'] }],
    };
    await run(loop('none'), results, [], port);
    expect(scopes).toEqual([{ except: ['F1'] }, { except: ['F2'] }, 'full', 'partial']);
  });

  it('selectFeedback báo conflict → rollback cả kết quả bước và goto, session failed internal_error', async () => {
    const port: FindingsPort = { ...fakePort([]), selectFeedback: () => () => 'conflict' };
    const id = await run(loop('findings'), { review: [{ status: 'failed', reason: 'step_failed', findings: [f] }] }, [], port);
    expect(h?.row(id)).toMatchObject({ state: 'failed', stateReason: 'internal_error' });
    expect(h?.db.prepare('SELECT COUNT(*) AS n FROM loop_counters').get<{ n: number }>()?.n).toBe(0);
  });
});
