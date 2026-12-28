// T-13-24 (F13 R1, R2): `check_result` / `policy_result` ghi cùng kết quả bước, trước `step_finished`, đúng một lần mỗi step run;
// chỉ số liệu, không có output của lệnh, finding, đường dẫn hay chi tiết vi phạm.
import {
  domainEventPayloadSchema, WorkflowSchema, type CheckRunResult, type DomainEventType, type HumanOutcome, type PolicyViolation, type SessionDetail,
  type StepResult,
} from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { applyHuman, type ReviewPort } from '../src/human/index.ts';
import type { StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

const C1 = '1'.repeat(40);
const APPROVAL = '01JFPOL0000000000000000001';
const SECRET = 'MOC-NOI-DUNG';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const result = (name: string, o: Partial<CheckRunResult> = {}): CheckRunResult => ({
  name, status: 'passed', exitCode: 0, durationMs: 7, summary: `${SECRET} tóm tắt`, findings: [], outputPath: `C:/${SECRET}/${name}.log`, cached: false, flaky: false, ...o,
});
const finding = { file: `${SECRET}.ts`, line: 1, severity: 'major', message: `${SECRET} lỗi` } as const;
const VIOLATIONS: PolicyViolation[] = [
  { rule: 'protected_paths', file: `${SECRET}/a.yml`, detail: `${SECRET} a`, heuristic: false },
  { rule: 'protected_paths', file: `${SECRET}/b.yml`, detail: `${SECRET} b`, heuristic: false },
  { rule: 'max_diff_lines', file: null, detail: `${SECRET} c`, heuristic: false },
];

/** Approval giả: một thẻ, quyết định đặt bằng `decide`. */
function fakeReview() {
  let outcome: HumanOutcome | null = null;
  const port: ReviewPort = {
    newApproval: () => ({ approvalId: APPROVAL, write: () => 'ok' }),
    outcome: () => outcome,
    pending: () => 0,
  };
  const decide = (c: ChatHarness, sessionId: string, out: HumanOutcome) =>
    applyHuman(c.services, { sessionId, session: 'queued', write: () => ((outcome = out), 'ok') });
  return { port, decide };
}

/** Chạy workflow `s1` (và `s2` nếu có) với kết quả của từng bước theo thứ tự lần chạy. */
async function run(uses: 'check' | 'test.other', results: StepResult[], extra: { onFail?: unknown } = {}) {
  const type = (id: string): StepType => ({
    id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: () => Promise.resolve(results.shift() ?? { status: 'passed', output: {} }),
  });
  const wf = WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
    steps: [{ id: 'code', uses: 'test.noop' }, { id: 'test', uses, ...(uses === 'check' ? { with: { checks: ['unit'] } } : {}), ...extra.onFail ? { on_fail: extra.onFail } : {} }],
  });
  const noop: StepType = { ...type('test.noop'), run: () => Promise.resolve({ status: 'passed', output: {} }) };
  h = chatHarness({ workflows: [wf], extraSteps: [noop, type(uses)] });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
  await h.settle();
  return session.id;
}

const events = (id: string) =>
  (h?.db.prepare('SELECT type, actor, payload_json AS p FROM events WHERE session_id = ? ORDER BY id').all<{ type: DomainEventType; actor: string; p: string }>(id) ?? [])
    .map((e) => ({ ...e, payload: JSON.parse(e.p) as Record<string, unknown> }));
const of = (id: string, type: DomainEventType) => events(id).filter((e) => e.type === type);

/** Đúng schema của contracts, không mang chuỗi của output / finding / vi phạm. */
function assertClean(id: string) {
  for (const e of [...of(id, 'check_result'), ...of(id, 'policy_result')]) {
    expect(domainEventPayloadSchema(e.type)?.safeParse(e.payload).error).toBeUndefined();
    expect(e.p).not.toContain(SECRET);
    expect(e.actor).toBe('check');
  }
}

describe('kernel/runner — event kết quả check / policy (T-13-24)', () => {
  it('AC-13-16: check trượt rồi goto, chạy lại đạt → hai `check_result` đúng thứ tự, mỗi cái ngay trước `step_finished` của nó', async () => {
    const id = await run('check', [
      { status: 'failed', reason: 'step_failed', findings: [], output: { checkedSha: C1, results: [
        result('lint', { cached: true, durationMs: 0 }), result('unit', { status: 'failed', exitCode: 1, reason: 'timeout', findings: [finding, finding] }),
      ] } },
      { status: 'passed', output: { checkedSha: C1, results: [result('unit', { flaky: true })] } },
    ], { onFail: { goto: 'code', max_attempts: 1, feedback: 'none' } });
    const row = { exitCode: 0, durationMs: 7, status: 'passed', cached: false, flaky: false, findings: 0 };
    expect(of(id, 'check_result').map((e) => e.payload)).toMatchObject([
      { stepId: 'test', checkedSha: C1, status: 'failed', results: [
        { ...row, name: 'lint', cached: true, durationMs: 0 }, { ...row, name: 'unit', status: 'failed', exitCode: 1, reason: 'timeout', findings: 2 },
      ] },
      { stepId: 'test', checkedSha: C1, status: 'passed', results: [{ ...row, name: 'unit', flaky: true }] },
    ]);
    const all = events(id);
    all.forEach((e, i) => {
      if (e.type === 'check_result') expect(all[i + 1]).toMatchObject({ type: 'step_finished', payload: { stepRunId: e.payload['stepRunId'], state: e.payload['status'] } });
    });
    assertClean(id);
  });

  it('bước check dừng trước khi check nào chạy (lệnh chưa tin cậy, lỗi cấu hình) hoặc step type khác trả output giống check → không ghi', async () => {
    const out = { checkedSha: C1, results: [result('unit')] };
    const none = await run('check', [{ status: 'failed', reason: 'config_error', findings: [], output: { checkedSha: C1, results: [] } }]);
    expect(of(none, 'step_finished').at(-1)?.payload).toMatchObject({ stepId: 'test', state: 'failed', reason: 'config_error' });
    expect(of(none, 'check_result')).toEqual([]);
    h?.dispose();
    const other = await run('test.other', [{ status: 'passed', output: out }]);
    expect(of(other, 'check_result')).toEqual([]);
  });

  /** Workflow `check` → `policy` (lõi chèn) → `git.pr`. */
  async function policyRun(violations: PolicyViolation[]) {
    const review = fakeReview();
    const step = (id: string, r: StepType['run']): StepType => ({ id, parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false }, run: r });
    h = chatHarness({
      review: review.port,
      workflows: [WorkflowSchema.parse({
        schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
        steps: [{ id: 'ck', uses: 'check', with: { checks: ['unit'] } }, { id: 'pr', uses: 'git.pr' }],
      })],
      extraSteps: [
        step('check', () => Promise.resolve({ status: 'passed', output: { checkedSha: C1, results: [result('unit')] } })),
        step('policy', (ctx) => Promise.resolve(violations.length
          ? ctx.human.requestApproval({ kind: 'policy_override', title: 'Policy', payload: { checkedSha: C1, violations } })
          : { status: 'passed', output: { checkedSha: C1, violations, overridden: false } })),
        step('git.pr', () => Promise.resolve({ status: 'passed', output: {} })),
      ],
    });
    const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
    await h.settle();
    return { c: h, id: session.id, review };
  }

  it('policy không vi phạm → một `policy_result` `passed`', async () => {
    const { id } = await policyRun([]);
    expect(of(id, 'policy_result').map((e) => e.payload)).toMatchObject([{ stepId: 'policy', checkedSha: C1, status: 'passed', violations: 0, rules: [] }]);
    expect(of(id, 'check_result')).toHaveLength(1);
    assertClean(id);
  });

  it.each([
    ['override', { decision: 'override', reason: 'đã xem, chấp nhận' }, 'passed'],
    ['reject', { decision: 'reject', comment: 'không sửa CI' }, 'failed'],
  ] as const)('AC-13-16: có vi phạm → `policy_result` `violations` ghi ngay khi chờ người; %s không ghi thêm lần nữa', async (_n, out, state) => {
    const { c, id, review } = await policyRun(VIOLATIONS);
    expect(c.row(id)).toMatchObject({ state: 'waiting' });
    const expected = [{ stepId: 'policy', checkedSha: C1, status: 'violations', violations: 3, rules: ['protected_paths', 'max_diff_lines'] }];
    expect(of(id, 'policy_result').map((e) => e.payload)).toMatchObject(expected);
    review.decide(c, id, out);
    await c.settle();
    expect(of(id, 'step_finished').find((e) => e.payload['stepId'] === 'policy')?.payload).toMatchObject({ state });
    expect(of(id, 'policy_result').map((e) => e.payload)).toMatchObject(expected);
    assertClean(id);
  });
});
