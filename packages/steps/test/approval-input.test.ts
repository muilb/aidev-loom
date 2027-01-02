// Bước `approval` / `input` (T-09-06, F09 R1–R3, R6, R10, R13) + bộ test contract step type (02 §4: bước dừng khi huỷ,
// trả đúng `waiting` của gateway, không ghi workspace — bước chỉ gọi `ctx.human` / `ctx.git` / `ctx.decide`). Gateway giả;
// `service-review` + lõi thật ở `engine-host/test/review-approvals.test.ts`.
import {
  type ApprovalWith, type DecisionAsk, type DecisionOutcome, type InputWith, ReviewApprovalPayloadSchema, type StepWaiting,
} from '@aidev/contracts';
import type { SessionWorkspace, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { approvalKindOf, approvalStep, BUILTIN_STEP_TYPES, inputStep, type ScopeDiffPort } from '../src/index.ts';

const HEAD = 'c'.repeat(40);
const DEC = '01JFDEC0000000000000000001';
const WS: SessionWorkspace = {
  path: 'C:/wt/S', branch: 'aidev/u/1-x', baseSha: 'b'.repeat(40), head: () => Promise.resolve(HEAD),
  changedFiles: () => Promise.resolve(['src/a.ts', 'src/b.ts']),
};
const DIFF = 'M src/a.ts (+1 -0)\n\n+x';
const WAIT = (waitFor: 'approval' | 'input'): StepWaiting => ({ status: 'waiting', waitFor, token: 'T1' });

interface Opts {
  ws?: SessionWorkspace | null;
  signal?: AbortSignal;
  baseStatus?: () => Promise<unknown>;
  ask?: (req: DecisionAsk) => Promise<DecisionOutcome>;
  /** null = engine chưa nối cổng đọc diff. */
  diff?: (() => ReturnType<ScopeDiffPort>) | null;
}

function setup<C>(config: C, o: Opts = {}) {
  const calls = { approval: [] as unknown[], input: [] as unknown[], ask: [] as DecisionAsk[], diff: [] as string[], baseStatus: 0 };
  const c: StepContext<C> = {
    ...NO_GATEWAYS,
    git: { ...NO_GATEWAYS.git, baseStatus: () => (calls.baseStatus++, (o.baseStatus ?? (() => Promise.resolve(null)))() as Promise<never>) },
    decide: { ...NO_GATEWAYS.decide, ask: (req) => (calls.ask.push(req), (o.ask ?? (() => Promise.reject(new Error('unsupported'))))(req)) },
    checks: {
      ...NO_GATEWAYS.checks,
      ...(o.diff === null ? {} : { scopeDiff: (from: string, to: string) => (calls.diff.push(`${from}..${to}`), (o.diff ?? (() => Promise.resolve(DIFF)))()) }),
    } as StepContext['checks'],
    human: {
      ...NO_GATEWAYS.human,
      requestApproval: (req) => (calls.approval.push(req), WAIT('approval')),
      requestInput: (req) => (calls.input.push(req), WAIT('input')),
    },
    ...(o.ws === null ? {} : { workspace: o.ws ?? WS }),
    config,
    step: { id: 'approve', uses: 'approval' } as unknown as StepContext['step'],
    session: { id: 'S', seq: 7, title: 'Thêm validate email', request: 'Chỉ sửa form đăng ký', params: {}, iteration: 1, projectId: 'P' },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: { index: 1, input: null },
    agents: { run: () => Promise.reject(new Error('không gọi agent')), noteRateLimited: () => {} },
    signal: o.signal ?? new AbortController().signal,
    sleep: () => Promise.resolve(),
  };
  return { c, calls };
}

const approval = (w: Partial<ApprovalWith> & { title?: string }) => approvalStep.parseConfig({ title: 'Duyệt thay đổi', ...w });
/** Payload bước đưa + phần dịch vụ đặt (`kind`, `title`, `expiresAt`, `onChanges`) phải khớp schema strict của contracts. */
function assertPayload(req: unknown): void {
  const r = req as { kind: string; title: string; payload: Record<string, unknown>; onChanges?: string };
  ReviewApprovalPayloadSchema.parse({ ...r.payload, kind: r.kind, title: r.title, expiresAt: null, onChanges: r.onChanges ?? null });
}

describe('steps/approval (T-09-06)', () => {
  it('đăng ký: id approval / input, parseConfig theo ApprovalWithSchema / InputWithSchema (strict), resume được, không ghi workspace', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'approval')).toBe(approvalStep);
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'input')).toBe(inputStep);
    expect(approval({})).toEqual({ title: 'Duyệt thay đổi', show: [] });
    expect(() => approvalStep.parseConfig({})).toThrow();
    expect(() => approval({ show: ['diff', 'diff'] })).toThrow();
    expect(() => approval({ expires_in: '0h' })).toThrow();
    expect(() => approvalStep.parseConfig({ title: 'x', auto_approve: true })).toThrow();
    expect(() => inputStep.parseConfig({ question: 'q' })).toThrow();
    for (const t of [approvalStep, inputStep]) expect(t.defaults).toMatchObject({ resumable: true, writes: false });
  });

  it('kind: changes khi và chỉ khi show có diff, còn lại plan', () => {
    expect([[], ['plan'], ['checks'], ['plan', 'checks'], ['diff'], ['plan', 'diff', 'checks']].map(approvalKindOf))
      .toEqual(['plan', 'plan', 'plan', 'plan', 'changes', 'changes']);
  });

  it('R1, R13: show [plan] → kind plan, chỉ headSha; không hỏi base / scope_drift; trả đúng waiting của gateway', async () => {
    const { c, calls } = setup(approval({ show: ['plan'], on_changes: 'plan', expires_in: '24h' }));
    expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
    expect(calls.approval).toEqual([{
      kind: 'plan', title: 'Duyệt thay đổi', expiresInMs: 24 * 3_600_000, onChanges: 'plan',
      payload: { show: ['plan'], headSha: HEAD, baseStatus: null, scopeDrift: null },
    }]);
    expect(calls.baseStatus).toBe(0);
    expect(calls.ask).toEqual([]);
    assertPayload(calls.approval[0]);
  });

  it('session không có worktree: headSha null, không gọi git / Jev kể cả khi có diff', async () => {
    const { c, calls } = setup(approval({ show: ['diff'] }), { ws: null });
    expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
    expect(calls.approval).toMatchObject([{ kind: 'changes', payload: { headSha: null, baseStatus: null } }]);
    expect(calls.approval[0]).not.toHaveProperty('expiresInMs');
    expect(calls.baseStatus).toBe(0);
    expect(calls.ask).toEqual([]);
    assertPayload(calls.approval[0]);
  });

  it('AC-09-12 (engine): base tiến 2 commit, xung đột a.ts → payload có baseStatus; vẫn chỉ là yêu cầu chờ người', async () => {
    const base = { aheadBy: 2, conflicts: ['a.ts'] };
    const { c, calls } = setup(approval({ show: ['diff', 'checks'] }), { baseStatus: () => Promise.resolve(base) });
    expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
    expect(calls.baseStatus).toBe(1);
    expect(calls.approval).toMatchObject([{ kind: 'changes', payload: { show: ['diff', 'checks'], headSha: HEAD, baseStatus: base } }]);
    assertPayload(calls.approval[0]);
  });

  it('R13: baseStatus lỗi / sai dạng → null, bước vẫn chờ người (chỉ hiển thị)', async () => {
    for (const bs of [() => Promise.reject(new Error('git hỏng')), () => Promise.resolve({ aheadBy: 0, conflicts: [] })]) {
      const { c, calls } = setup(approval({ show: ['diff'] }), { baseStatus: bs });
      expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
      expect(calls.approval).toMatchObject([{ payload: { baseStatus: null } }]);
    }
  });

  it('T-14-19: cổng trả null (Jev tắt) → vẫn hỏi để có dòng `disabled`, không kèm diff; Jev vừa được bật mà trả lời → không dùng câu trả lời đó', async () => {
    const ask = (): Promise<DecisionOutcome> => Promise.resolve({ kind: 'decided', label: 'yes', source: 'jev', decisionId: DEC, answer: { type: 'noul', p: 0.9 } });
    const { c, calls } = setup(approval({ show: ['diff'] }), { ask, diff: () => Promise.resolve(null) });
    expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
    expect(calls.ask.map((a) => a.state.map((s) => s.title))).toEqual([['Task']]);
    expect(calls.approval).toMatchObject([{ payload: { scopeDrift: null } }]);
  });

  it('AC-09-08 (engine, một phần), INV-15: decide giả trả scope_drift 0.9 → chỉ vào payload; câu hỏi noul ngưỡng 0.7, diff là dữ liệu không tin cậy', async () => {
    const ask = (): Promise<DecisionOutcome> => Promise.resolve({ kind: 'decided', label: 'yes', source: 'jev', decisionId: DEC, answer: { type: 'noul', p: 0.9 } });
    const { c, calls } = setup(approval({ show: ['diff'] }), { ask });
    // Kết quả bước giống hệt khi không có Jev: chỉ `waiting`, không passed / failed, không đổi kind / nút.
    expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
    expect(calls.approval).toMatchObject([{ kind: 'changes', payload: { scopeDrift: { decisionId: DEC, probability: 0.9 } } }]);
    assertPayload(calls.approval[0]);
    expect(calls.ask).toHaveLength(1);
    expect(calls.ask[0]).toMatchObject({ point: 'approval.scope_drift', question: { type: 'noul', instructions: expect.stringContaining('beyond the scope of the task') as string }, rule: { threshold: 0.7 }, onUncertain: 'safe' });
    expect(calls.diff).toEqual([`${WS.baseSha}..${HEAD}`]);
    expect(calls.ask[0]?.state).toEqual([
      { title: 'Task', text: 'Thêm validate email\n\nChỉ sửa form đăng ký' },
      { title: 'Diff', text: DIFF, untrusted: true },
    ]);
  });

  it('R10: chưa có Decider (ném) / Jev tắt (escalate_human) / không chắc / id sai → scopeDrift null, bước vẫn chờ', async () => {
    const outs: (() => Promise<DecisionOutcome>)[] = [
      () => Promise.reject(new Error('decide chưa có ở bản này (F14)')),
      () => Promise.resolve({ kind: 'escalate_human', cause: 'disabled', pendingId: 'p' } as DecisionOutcome),
      () => Promise.resolve({ kind: 'failed', reason: 'decision_uncertain', cause: 'uncertain', decisionId: DEC } as DecisionOutcome),
      () => Promise.resolve({ kind: 'decided', label: 'no', source: 'default', decisionId: DEC }),
      () => Promise.resolve({ kind: 'decided', label: 'yes', source: 'jev', decisionId: 'x', answer: { type: 'noul', p: 0.9 } }),
    ];
    for (const ask of outs) {
      const { c, calls } = setup(approval({ show: ['diff'] }), { ask });
      expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
      expect(calls.approval).toMatchObject([{ payload: { scopeDrift: null } }]);
    }
  });

  it('T-14-10: không có gì để hỏi (chưa commit, diff rỗng, chưa nối cổng, đọc diff lỗi) → không gọi Jev, scopeDrift null, bước vẫn chờ', async () => {
    const cases: Opts[] = [
      { ws: { ...WS, head: () => Promise.resolve(WS.baseSha) } }, { diff: () => Promise.resolve('') }, { diff: null }, { diff: () => Promise.reject(new Error('git hỏng')) },
    ];
    for (const o of cases) {
      const { c, calls } = setup(approval({ show: ['diff'] }), o);
      expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
      expect(calls.ask).toEqual([]);
      expect(calls.approval).toMatchObject([{ kind: 'changes', payload: { scopeDrift: null } }]);
    }
  });

  it('T-09-20: đọc diff quá hạn → không hỏi Jev, payload có hạn đã quá, bước vẫn chờ', async () => {
    const { c, calls } = setup(approval({ show: ['diff'] }), { diff: () => Promise.resolve({ lateMs: 5000 }) });
    expect(await approvalStep.run(c)).toEqual(WAIT('approval'));
    expect(calls.ask).toEqual([]);
    expect(calls.approval).toMatchObject([{ kind: 'changes', payload: { scopeDrift: null, scopeDiffLateMs: 5000 } }]);
    assertPayload(calls.approval[0]);
  });

  it('contract: huỷ trước khi gửi → failed interrupted, không tạo approval; worktree lỗi → workspace_error', async () => {
    const ac = new AbortController();
    ac.abort();
    const a = setup(approval({ show: ['diff'] }), { signal: ac.signal });
    expect(await approvalStep.run(a.c)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(a.calls.approval).toEqual([]);
    // Huỷ trong lúc chờ base / Jev: không gửi yêu cầu.
    const ac2 = new AbortController();
    const b = setup(approval({ show: ['diff'] }), { signal: ac2.signal, baseStatus: () => (ac2.abort(), Promise.resolve(null)) });
    expect(await approvalStep.run(b.c)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(b.calls.approval).toEqual([]);
    const broken = { ...WS, head: () => Promise.reject(new Error('worktree mất')) };
    const d = setup(approval({}), { ws: broken });
    expect(await approvalStep.run(d.c)).toMatchObject({ status: 'failed', reason: 'workspace_error', message: 'worktree mất' });
    expect(d.calls.approval).toEqual([]);
  });
});

describe('steps/input (T-09-06)', () => {
  const W: InputWith = inputStep.parseConfig({ question: 'Chọn phạm vi test', schema: { scope: { type: 'enum', values: ['smoke', 'full'] } } });

  it('AC-09-06 (bước), R3: form từ schema → requestInput, trả waiting(input) của gateway', async () => {
    const { c, calls } = setup(W);
    expect(await inputStep.run(c)).toEqual(WAIT('input'));
    expect(calls.input).toEqual([{ question: 'Chọn phạm vi test', schema: { scope: { type: 'enum', values: ['smoke', 'full'] } } }]);
    expect(calls.approval).toEqual([]);
  });

  it('contract: huỷ → failed interrupted, không hỏi người', async () => {
    const ac = new AbortController();
    ac.abort();
    const { c, calls } = setup(W, { signal: ac.signal });
    expect(await inputStep.run(c)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(calls.input).toEqual([]);
  });
});
