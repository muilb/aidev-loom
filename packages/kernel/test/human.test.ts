// T-09-02: cổng người tham gia của lõi (F09, ADR-014 §2) — `ctx.human` trên `ReviewPort` giả, `applyHuman` một
// transaction (INV-03), `waiting` nhả slot (INV-05), áp quyết định khi session chạy lại (AC-09-01, AC-09-02, AC-09-03).
import { ApiFailure, WorkflowSchema, type HumanOutcome, type SessionDetail, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { applyHuman, HUMAN_FEEDBACK_MAX_BYTES, type HumanSessionChange, type ReviewPort, type ReviewWrite } from '../src/index.ts';
import type { StepContext, StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

/** `ReviewPort` giả trên bảng `approvals` thật: phần ghi INSERT / UPDATE … WHERE state = 'pending' như `service-review`. */
function fakeReview(o: { newWrite?: ReviewWrite } = {}) {
  let n = 0;
  const outcomes = new Map<string, HumanOutcome>();
  const port: ReviewPort & { requests: unknown[] } = {
    requests: [],
    newApproval(at, req) {
      port.requests.push(req);
      const approvalId = `01JFAPPR0000000000000000${String(++n).padStart(2, '0')}`;
      const kind = req.type === 'approval' ? req.kind : (req.kind ?? 'input');
      const write: ReviewWrite = o.newWrite ?? ((db, emit) => {
        const stepId = db.prepare('SELECT step_id AS s FROM step_runs WHERE id = ?').get<{ s: string }>(at.stepRunId)?.s ?? '';
        db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES (?, ?, ?, ?, 'pending', '{}')`)
          .run(approvalId, at.sessionId, at.stepRunId, kind);
        emit({
          type: 'approval_requested', actor: 'system', sessionId: at.sessionId,
          payload: { approvalId, kind, stepId, title: req.type === 'approval' ? req.title : req.question, expiresAt: null, notify: true },
        });
        return 'ok';
      });
      return { approvalId, write };
    },
    outcome: (id) => outcomes.get(id) ?? null,
    pending: () => h?.db.prepare(`SELECT COUNT(*) AS n FROM approvals WHERE state = 'pending'`).get<{ n: number }>()?.n ?? 0,
  };
  /** Phần ghi của `approval.decide` / `input.submit`: chỉ approval `pending` nhận quyết định (R9). */
  const decideWrite = (approvalId: string, out: HumanOutcome): ReviewWrite => (db, emit) => {
    const r = db.prepare(`UPDATE approvals SET state = 'decided', decision = ? WHERE id = ? AND state = 'pending'`).run(out.decision, approvalId);
    if (r.changes === 0) return 'conflict';
    const row = db.prepare('SELECT session_id AS s, kind FROM approvals WHERE id = ?').get<{ s: string; kind: 'changes' }>(approvalId);
    emit({
      type: 'approval_decided', actor: 'user', sessionId: row?.s ?? null,
      payload: { approvalId, kind: row?.kind ?? 'changes', decision: out.decision, comment: 'comment' in out ? out.comment.slice(0, 200) : null, actor: 'user' },
    });
    outcomes.set(approvalId, out);
    return 'ok';
  };
  return { port, outcomes, decideWrite };
}

type Review = ReturnType<typeof fakeReview>;

function recordStep(seen: StepContext[]): StepType {
  return {
    id: 'test.record', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: false, writes: false },
    run(ctx) {
      seen.push(ctx);
      return Promise.resolve({ status: 'passed', output: {} });
    },
  };
}

function approvalStep(calls: string[]): StepType {
  return {
    id: 'test.approval', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run(ctx) {
      calls.push(ctx.stepRunId);
      const onChanges = (ctx.config as { on_changes?: string }).on_changes;
      return Promise.resolve(ctx.human.requestApproval({ kind: 'changes', title: 'Duyệt thay đổi', payload: {}, ...(onChanges ? { onChanges } : {}) }));
    },
  };
}

const askStep: StepType = {
  id: 'test.ask', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
  run: (ctx) => Promise.resolve(ctx.human.requestInput({ question: 'Chọn phạm vi test', schema: { scope: { type: 'enum', values: ['smoke', 'full'] } } })),
};

function wf(steps: unknown[]): Workflow {
  return WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps });
}

const CODE_APPROVE_DONE = wf([
  { id: 'code', uses: 'test.record' },
  { id: 'approve', uses: 'test.approval', with: { on_changes: 'code' } },
  { id: 'done', uses: 'test.record' },
]);

async function start(review: Review, workflow: Workflow, o: { seen?: StepContext[]; calls?: string[]; maxParallel?: number } = {}) {
  h ??= chatHarness({
    workflows: [workflow], review: review.port, maxParallel: o.maxParallel ?? 2,
    extraSteps: [recordStep(o.seen ?? []), approvalStep(o.calls ?? []), askStep],
  });
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  await h.settle();
  return session.id;
}

function approvalId(sessionId: string): string {
  const id = h?.db.prepare(`SELECT id FROM approvals WHERE session_id = ? AND state = 'pending'`).get<{ id: string }>(sessionId)?.id;
  if (!id) throw new Error('không có approval pending');
  return id;
}

async function decide(review: Review, sessionId: string, out: HumanOutcome, session: HumanSessionChange = 'queued') {
  if (!h) throw new Error('chưa có harness');
  applyHuman(h.services, { sessionId, write: review.decideWrite(approvalId(sessionId), out), session });
  await h.settle();
}

function stepRuns(sessionId: string) {
  return h?.db.prepare('SELECT step_id AS stepId, state, reason, cause, iteration, output_json AS o FROM step_runs WHERE session_id = ? ORDER BY id')
    .all<{ stepId: string; state: string; reason: string | null; cause: string; iteration: number; o: string | null }>(sessionId) ?? [];
}

const count = (sql: string, ...p: unknown[]) => h?.db.prepare(sql).get<{ n: number }>(...p)?.n ?? -1;

describe('kernel/human — cổng người tham gia (T-09-02)', () => {
  it('AC-09-01, INV-05: vào approval → waiting(approval), nhả slot + lease, session đang xếp hàng được chạy; approval ghi cùng transaction (INV-03)', async () => {
    const review = fakeReview();
    const first = await start(review, CODE_APPROVE_DONE, { maxParallel: 1 });
    expect(h?.row(first)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
    expect(count('SELECT COUNT(*) AS n FROM leases WHERE session_id = ?', first)).toBe(0);
    // Cùng một commit: `approval_requested` (phần ghi của dịch vụ) đứng ngay trước `session_state` → waiting.
    const evs = h?.committed.filter((e) => e.sessionId === first).map((e) => e.type) ?? [];
    const i = evs.indexOf('approval_requested');
    expect(evs.slice(i, i + 2)).toEqual(['approval_requested', 'session_state']);
    expect(count(`SELECT COUNT(*) AS n FROM approvals WHERE session_id = ? AND state = 'pending'`, first)).toBe(1);
    // maxParallel 1: session thứ hai chỉ chạy được vì session đầu đã nhả slot.
    const second = await start(review, CODE_APPROVE_DONE);
    expect(h?.row(second)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
    expect(h?.engine.scheduler.slots().running).toBe(0);
    expect(review.port.requests[0]).toMatchObject({ type: 'approval', kind: 'changes', title: 'Duyệt thay đổi', onChanges: 'code' });
  });

  it('approve → waiting → queued → bước approval passed (không chạy lại bước), sang bước kế, succeeded', async () => {
    const review = fakeReview();
    const calls: string[] = [];
    const id = await start(review, CODE_APPROVE_DONE, { calls });
    const aid = approvalId(id);
    await decide(review, id, { decision: 'approve' });
    expect(h?.row(id).state).toBe('succeeded');
    expect(calls).toHaveLength(1);
    const approve = stepRuns(id).find((s) => s.stepId === 'approve');
    expect(approve).toMatchObject({ state: 'passed' });
    expect(JSON.parse(approve?.o ?? 'null')).toEqual({ approvalId: aid, decision: 'approve' });
    const queued = h?.committed.find((e) => e.sessionId === id && e.type === 'session_state' && (e.payload as { to: string }).to === 'queued');
    expect(queued?.actor).toBe('user');
  });

  it('override → passed, output giữ lý do', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    await decide(review, id, { decision: 'override', reason: 'vi phạm đã được chấp nhận' });
    expect(h?.row(id).state).toBe('succeeded');
    expect(JSON.parse(stepRuns(id).find((s) => s.stepId === 'approve')?.o ?? 'null')).toMatchObject({ decision: 'override', reason: 'vi phạm đã được chấp nhận' });
  });

  it('AC-09-02 (engine): request_changes → goto on_changes cause request_changes, iteration +1, comment vào ctx.humanFeedback', async () => {
    const review = fakeReview();
    const seen: StepContext[] = [];
    const id = await start(review, CODE_APPROVE_DONE, { seen });
    const aid = approvalId(id);
    await decide(review, id, { decision: 'request_changes', comment: 'thiếu test cho nhánh lỗi' });
    expect(h?.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
    expect(seen.map((c) => [c.step.id, c.cause, c.iteration, c.humanFeedback ?? null])).toEqual([
      ['code', 'start', 1, null],
      ['code', 'request_changes', 2, { approvalId: aid, comment: 'thiếu test cho nhánh lỗi' }],
    ]);
    expect(count(`SELECT count AS n FROM loop_counters WHERE from_step_id = 'approve' AND to_step_id = 'code'`)).toBe(1);
    const loop = h?.committed.find((e) => e.type === 'loop_iteration');
    expect(loop?.payload).toMatchObject({ cause: 'request_changes', fromStep: 'approve', toStep: 'code', count: 1, max: 3 });
    await decide(review, id, { decision: 'approve' });
    expect(h?.row(id).state).toBe('succeeded');
    // Bước sau bước on_changes không nhận humanFeedback.
    expect(seen.at(-1)).toMatchObject({ step: { id: 'done' } });
    expect(seen.at(-1)?.humanFeedback).toBeUndefined();
  });

  it('humanFeedback nối qua resume của bước on_changes; comment cắt ≤ 8 KB', async () => {
    const review = fakeReview();
    const seen: StepContext[] = [];
    let fail = true;
    const flaky: StepType = {
      id: 'test.flaky', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
      run(ctx) {
        seen.push(ctx);
        if (ctx.cause === 'request_changes' && fail) {
          fail = false;
          return Promise.resolve({ status: 'failed', reason: 'budget_exceeded', findings: [] });
        }
        return Promise.resolve({ status: 'passed', output: {} });
      },
    };
    const flow = wf([{ id: 'code', uses: 'test.flaky' }, { id: 'approve', uses: 'test.approval', with: { on_changes: 'code' } }]);
    h = chatHarness({ workflows: [flow], review: review.port, extraSteps: [flaky, approvalStep([])] });
    const id = await start(review, flow);
    const long = 'ữ'.repeat(4000); // 3 byte mỗi ký tự → 12 000 byte
    await decide(review, id, { decision: 'request_changes', comment: long });
    expect(h.row(id)).toMatchObject({ state: 'failed', stateReason: 'budget_exceeded' });
    await h.call('session.resume', { sessionId: id });
    await h.settle();
    const fb = seen.map((c) => [c.cause, c.humanFeedback?.comment.length ?? 0]);
    const clipped = Math.floor(HUMAN_FEEDBACK_MAX_BYTES / 3);
    expect(fb).toEqual([['start', 0], ['request_changes', clipped], ['resume', clipped]]);
    expect(new TextEncoder().encode(seen[1]?.humanFeedback?.comment).length).toBeLessThanOrEqual(HUMAN_FEEDBACK_MAX_BYTES);
  });

  it('max_attempts mặc định 3: sửa được 3 lần, lần thứ 4 hết lượt → như stop (failed step_failed)', async () => {
    const review = fakeReview();
    const seen: StepContext[] = [];
    const id = await start(review, CODE_APPROVE_DONE, { seen });
    for (let i = 1; i <= 3; i++) {
      await decide(review, id, { decision: 'request_changes', comment: `lần ${i}` });
      expect(h?.row(id).state).toBe('waiting');
    }
    await decide(review, id, { decision: 'request_changes', comment: 'lần 4' });
    expect(h?.row(id)).toMatchObject({ state: 'failed', stateReason: 'step_failed', resumable: 1 });
    expect(seen.filter((c) => c.step.id === 'code')).toHaveLength(4);
    expect(count(`SELECT count AS n FROM loop_counters WHERE from_step_id = 'approve'`)).toBe(3);
  });

  it('on_fail.goto cùng đích của bước approval đặt max_attempts cho "Yêu cầu sửa"', async () => {
    const review = fakeReview();
    const id = await start(review, wf([
      { id: 'code', uses: 'test.record' },
      { id: 'approve', uses: 'test.approval', with: { on_changes: 'code' }, on_fail: { goto: 'code', max_attempts: 1, feedback: 'none' } },
    ]));
    await decide(review, id, { decision: 'request_changes', comment: 'lần 1' });
    expect(h?.row(id).state).toBe('waiting');
    await decide(review, id, { decision: 'request_changes', comment: 'lần 2' });
    expect(h?.row(id)).toMatchObject({ state: 'failed', stateReason: 'step_failed' });
  });

  it('AC-09-03 (engine): reject → failed approval_rejected (không resumable), step run failed; lõi không đụng worktree', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    await decide(review, id, { decision: 'reject', comment: 'sai hướng' });
    expect(h?.row(id)).toMatchObject({ state: 'failed', stateReason: 'approval_rejected', resumable: 0 });
    expect(stepRuns(id).find((s) => s.stepId === 'approve')).toMatchObject({ state: 'failed', reason: 'approval_rejected' });
    expect(stepRuns(id).some((s) => s.stepId === 'done')).toBe(false);
  });

  it('input: submit → output = values, dùng được qua {{steps.ask.output.scope}}', async () => {
    const review = fakeReview();
    const seen: StepContext[] = [];
    const id = await start(review, wf([{ id: 'ask', uses: 'test.ask' }, { id: 'use', uses: 'test.record', with: { scope: '{{steps.ask.output.scope}}' } }]), { seen });
    expect(h?.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(review.port.requests[0]).toMatchObject({ type: 'input', question: 'Chọn phạm vi test' });
    await decide(review, id, { decision: 'submit', values: { scope: 'full' } });
    expect(h?.row(id).state).toBe('succeeded');
    expect(JSON.parse(stepRuns(id)[0]?.o ?? 'null')).toEqual({ scope: 'full' });
    expect(seen[0]?.config).toEqual({ scope: 'full' });
  });

  it('INV-03, AC-09-05 (engine): quyết định lần hai → conflict, rollback cả event lẫn state', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    const aid = approvalId(id);
    if (!h) throw new Error('harness');
    applyHuman(h.services, { sessionId: id, write: review.decideWrite(aid, { decision: 'approve' }), session: 'queued' });
    const events = count('SELECT COUNT(*) AS n FROM events');
    const err = (() => {
      try {
        applyHuman(h.services, { sessionId: id, write: review.decideWrite(aid, { decision: 'reject', comment: 'muộn' }), session: 'queued' });
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(err).toBeInstanceOf(ApiFailure);
    expect((err as ApiFailure).error).toMatchObject({ code: 'conflict', reason: 'decided' });
    expect(count('SELECT COUNT(*) AS n FROM events')).toBe(events);
    expect(h.row(id).state).toBe('queued');
    expect(review.outcomes.get(aid)).toEqual({ decision: 'approve' });
  });

  it('INV-03: phần ghi ghi xong rồi chuyển state lỗi (session không chờ) → rollback cả phần ghi', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    const aid = approvalId(id);
    await decide(review, id, { decision: 'approve' });
    if (!h) throw new Error('harness');
    h.db.prepare(`UPDATE approvals SET state = 'pending' WHERE id = ?`).run(aid);
    const events = count('SELECT COUNT(*) AS n FROM events');
    expect(() => applyHuman(h?.services as never, { sessionId: id, write: review.decideWrite(aid, { decision: 'approve' }), session: 'queued' })).toThrow(ApiFailure);
    expect(count(`SELECT COUNT(*) AS n FROM approvals WHERE id = ? AND state = 'pending'`, aid)).toBe(1);
    expect(count('SELECT COUNT(*) AS n FROM events')).toBe(events);
  });

  it('INV-03: phần ghi lúc vào approval báo conflict → không waiting, không approval, session failed internal_error', async () => {
    const review = fakeReview({ newWrite: () => 'conflict' });
    const id = await start(review, CODE_APPROVE_DONE);
    expect(h?.row(id)).toMatchObject({ state: 'failed', stateReason: 'internal_error', resumable: 1 });
    expect(count('SELECT COUNT(*) AS n FROM approvals')).toBe(0);
    expect(h?.committed.some((e) => e.sessionId === id && (e.payload as { to?: string }).to === 'waiting')).toBe(false);
  });

  it('failed (hết hạn): waiting → failed approval_expired resumable, step run kết thúc; resume chạy lại bước approval bằng step run mới', async () => {
    const review = fakeReview();
    const calls: string[] = [];
    const id = await start(review, CODE_APPROVE_DONE, { calls });
    const aid = approvalId(id);
    if (!h) throw new Error('harness');
    const expire: ReviewWrite = (db) => (db.prepare(`UPDATE approvals SET state = 'expired' WHERE id = ? AND state = 'pending'`).run(aid).changes ? 'ok' : 'conflict');
    applyHuman(h.services, { sessionId: id, write: expire, session: { failed: 'approval_expired', resumable: true }, actor: 'system' });
    expect(h.row(id)).toMatchObject({ state: 'failed', stateReason: 'approval_expired', resumable: 1 });
    expect(stepRuns(id).find((s) => s.stepId === 'approve')).toMatchObject({ state: 'failed', reason: 'approval_expired' });
    await h.call('session.resume', { sessionId: id });
    await h.settle();
    expect(h.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
    expect(calls).toHaveLength(2);
    expect(stepRuns(id).filter((s) => s.stepId === 'approve').map((s) => s.cause)).toEqual(['start', 'resume']);
  });

  it('chạy lại khi chưa có quyết định → về lại waiting, không tạo approval mới', async () => {
    const review = fakeReview();
    const calls: string[] = [];
    const id = await start(review, CODE_APPROVE_DONE, { calls });
    if (!h) throw new Error('harness');
    applyHuman(h.services, { sessionId: id, write: () => 'ok', session: 'queued' });
    await h.settle();
    expect(h.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'approval' });
    expect(calls).toHaveLength(1);
    expect(count('SELECT COUNT(*) AS n FROM approvals')).toBe(1);
  });

  it('applyHuman queued khi session không chờ người → conflict', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    await decide(review, id, { decision: 'approve' });
    expect(() => applyHuman(h?.services as never, { sessionId: id, write: () => 'ok', session: 'queued' })).toThrow(ApiFailure);
  });

  it('applyHuman không đụng session waiting(children): chỉ waiting(approval|input) nhận quyết định', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    h?.db.prepare(`UPDATE sessions SET waiting_for = 'children' WHERE id = ?`).run(id);
    for (const session of ['queued', { failed: 'approval_expired' }] as const) {
      expect(() => applyHuman(h?.services as never, { sessionId: id, write: () => 'ok', session })).toThrow(ApiFailure);
    }
    expect(h?.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'children' });
  });

  it('F03 R3: session.get pendingApprovalId = approval đang chờ (approval); đã có quyết định hay rời waiting → null', async () => {
    const review = fakeReview();
    const get = async (sessionId: string) => (await h?.call<SessionDetail>('session.get', { sessionId }))?.pendingApprovalId;
    const id = await start(review, CODE_APPROVE_DONE);
    const aid = approvalId(id);
    expect(await get(id)).toBe(aid);
    // Quyết định đã ghi, session chưa chạy lại: không còn việc chờ.
    review.outcomes.set(aid, { decision: 'approve' });
    expect(await get(id)).toBeNull();
    review.outcomes.delete(aid);
    await decide(review, id, { decision: 'approve' });
    expect(h?.row(id).state).toBe('succeeded');
    expect(await get(id)).toBeNull();
  });

  it('F03 R3: approval_decided (session chưa chạy lại) → đẩy SessionDetail mới, pendingApprovalId null', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    const aid = approvalId(id);
    const pushed = () => (h as ChatHarness).published.filter((p) => p.topic === `session:${id}`).flatMap((p) => (p.events as { session: SessionDetail }[]).map((e) => e.session));
    expect(pushed().at(-1)?.pendingApprovalId).toBe(aid);
    // Chỉ phần ghi của dịch vụ (event approval_decided), không chuyển state.
    h?.services.events.transact((emit) => review.decideWrite(aid, { decision: 'approve' })(h?.db as never, emit));
    await h?.settle();
    expect(h?.row(id).state).toBe('waiting');
    expect(pushed().at(-1)).toMatchObject({ state: 'waiting', pendingApprovalId: null });
  });

  it('F03 R3: pendingApprovalId của waiting(input)', async () => {
    const review = fakeReview();
    const get = async (sessionId: string) => (await h?.call<SessionDetail>('session.get', { sessionId }))?.pendingApprovalId;
    const ask = await start(review, wf([{ id: 'ask', uses: 'test.ask' }]));
    expect(h?.row(ask)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(await get(ask)).toBe(approvalId(ask));
  });

  it('F03 R3: pendingApprovalId theo bước hiện tại — step run cũ của bước khác không tính', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    h?.db.prepare('UPDATE sessions SET current_step_id = ? WHERE id = ?').run('code', id);
    expect((await h?.call<SessionDetail>('session.get', { sessionId: id }))?.pendingApprovalId).toBeNull();
  });

  it('topic approvals: đẩy số đang chờ sau commit khi đổi', async () => {
    const review = fakeReview();
    const id = await start(review, CODE_APPROVE_DONE);
    await decide(review, id, { decision: 'approve' });
    const pushes = h?.published.filter((p) => p.topic === 'approvals').flatMap((p) => p.events) ?? [];
    expect(pushes).toEqual([{ type: 'approvals', pending: 1 }, { type: 'approvals', pending: 0 }]);
  });

  it('không nối ReviewPort → ctx.human lấy từ stepGateways (engine-host), không có topic approvals', async () => {
    const seen: string[] = [];
    h = chatHarness({
      workflows: [wf([{ id: 'approve', uses: 'test.approval' }])],
      extraSteps: [approvalStep(seen)],
    });
    const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'x', projectId: PROJECT_ID });
    await h.settle();
    expect(h.row(session.id)).toMatchObject({ state: 'failed', stateReason: 'internal_error' });
    expect(h.published.some((p) => p.topic === 'approvals')).toBe(false);
  });
});
