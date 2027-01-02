// T-14-15 (F14, 02 §5b, ADR-014 §2): phần quyết định trong lõi — registry decision provider, `ctx.decide` khi chưa nối,
// `DecisionLedger.stage` ghi dòng `decisions` + event trong đúng transaction kết quả bước / `applyHuman` (INV-16, AC-14-11).
import {
  WorkflowSchema, type DecisionGateway, type DecisionOutcome, type DecisionProvider, type DecisionRecord, type DomainEventView,
  type SessionDetail, type StepGatewayAt, type StepResult,
} from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyHuman, createDecisionProviderRegistry, decisionLedger, type FindingsPort, type HumanSessionChange, type ReviewPort, type ReviewWrite, writeSessionlessDecision,
} from '../src/index.ts';
import type { StepContext, StepType } from '../src/runner/index.ts';
import type { SessionWorktreePort } from '../src/session/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';
import { PROJECT_ID, type StubOptions } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const did = (n: number) => `01JFDEC00000000000000000${String(n).padStart(2, '0')}`;
const APPROVAL = '01JFAPPR000000000000000001';

function record(at: { sessionId: string; stepRunId: string }, over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id: did(1), sessionId: at.sessionId, stepRunId: at.stepRunId, point: 'step:triage', questionKey: 'triage', questionHash: 'a'.repeat(64),
    question: { type: 'choice', instructions: 'Loại task?', criteria: { bugfix: 'Sửa lỗi', feature: null, other: null } },
    stateHash: 'b'.repeat(64), statePath: `sessions/${at.sessionId}/decisions/${did(1)}.json`, truncated: true, provider: 'jev', profile: 'typesafe',
    model: 'jev-1.14.0', optionSeed: 42, answer: { type: 'choice', choice: 'feature', probabilities: { feature: 0.86, other: 0.14 }, confidence: 0.9 },
    label: 'feature', probability: 0.86, confidence: 0.9, threshold: 0.85, source: 'jev', cause: null, error: null, latencyMs: 400,
    usage: { inputTokens: 900, outputTokens: 61 }, subject: { type: 'approval', id: APPROVAL }, createdAt: 123, ...over,
  };
}

const atOf = (ctx: StepContext) => ({ sessionId: ctx.session.id, stepRunId: ctx.stepRunId });

type Run = (ctx: StepContext, stage: (over?: Partial<DecisionRecord>) => void) => StepResult | Promise<StepResult>;

interface Started {
  h: ChatHarness;
  id: string;
  /** Mỗi phần tử = event của một transaction đã commit (bus phát một lần cho mỗi transaction ngoài cùng). */
  batches: DomainEventView[][];
}

/** Chạy workflow một bước `test.ask` với `run` cho trước, trên lõi thật + DB đúng migration. */
async function start(run: Run, o: Partial<StubOptions> & { before?: (h: ChatHarness) => void; settle?: boolean } = {}): Promise<Started> {
  const { before, settle, ...stub } = o;
  const step: StepType = {
    id: 'test.ask', parseConfig: (raw) => raw ?? {}, defaults: { timeoutMin: 1, resumable: true, writes: false },
    run: async (ctx) => run(ctx, (over) => decisionLedger(hh.services).stage(record(atOf(ctx), over))),
  };
  const hh = chatHarness({
    workflows: [WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [{ id: 'ask', uses: 'test.ask' }] })],
    extraSteps: [step], ...stub,
  });
  h = hh;
  before?.(hh);
  const batches: DomainEventView[][] = [];
  hh.services.bus.subscribe((evs) => void batches.push([...evs]));
  const { session } = await hh.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa lỗi', projectId: PROJECT_ID });
  if (settle !== false) await hh.settle();
  return { h: hh, id: session.id, batches };
}

const passed: StepResult = { status: 'passed', output: {} };
const rows = (x: ChatHarness) => x.db.prepare('SELECT * FROM decisions ORDER BY id').all<Record<string, unknown>>();
const isDecision = (e: DomainEventView) => e.type.startsWith('decision_');
const decisionEvents = (x: ChatHarness) => x.committed.filter(isDecision);
/** Loại event của transaction chứa event quyết định đầu tiên. */
const batchOf = (s: Started) => s.batches.find((b) => b.some(isDecision))?.map((e) => e.type);

/** `ReviewPort` tối thiểu: một approval `input` mỗi session; `outcome` do test đặt. */
function reviewPort(o: { write?: ReviewWrite } = {}): ReviewPort {
  return {
    newApproval: (at) => ({
      approvalId: APPROVAL,
      write: o.write ?? ((db) => {
        db.prepare(`INSERT INTO approvals (id, session_id, step_run_id, kind, state, payload_json) VALUES (?, ?, ?, 'input', 'pending', '{}')`)
          .run(APPROVAL, at.sessionId, at.stepRunId);
        return 'ok';
      }),
    }),
    outcome: () => null,
    pending: () => 0,
  };
}
const askHuman: Run = (ctx) => ctx.human.requestInput({ question: 'Loại task?', schema: {}, kind: 'decision' });

describe('kernel/decider — registry và cổng chưa nối (T-14-15)', () => {
  it('registry decision provider: đăng ký, lấy theo id, trùng id → lỗi', () => {
    const p = { manifest: { id: 'jev' } } as DecisionProvider;
    const r = createDecisionProviderRegistry();
    r.register(p);
    expect(r.get('jev')).toBe(p);
    expect(r.get('khac')).toBeUndefined();
    expect(() => r.register(p)).toThrow(/đã đăng ký/);
  });

  it('chưa nối DecisionGateway → escalate_human cause disabled, không có dòng / event nào; recordHuman là lỗi', async () => {
    const out: DecisionOutcome[] = [];
    const s = await start(async (ctx) => {
      out.push(await ctx.decide.ask({ point: 'step:triage', state: [], question: { type: 'noul', instructions: 'x' }, rule: {}, onUncertain: 'fail' }));
      expect(() => ctx.decide.recordHuman('p', 'x')).toThrow(/chưa nối/);
      return passed;
    });
    expect(out).toEqual([{ kind: 'escalate_human', cause: 'disabled', pendingId: expect.stringMatching(/^[0-9A-Z]{26}$/) as string }]);
    expect(s.h.row(s.id).state).toBe('succeeded');
    expect(rows(s.h)).toEqual([]);
    expect(decisionEvents(s.h)).toEqual([]);
  });

  it('đã nối → ctx.decide là bản cài của đúng step run', async () => {
    const calls: StepGatewayAt[] = [];
    const gateway: DecisionGateway = { ask: () => Promise.reject(new Error('không dùng')), recordHuman: () => 'x' };
    const seen: StepContext[] = [];
    const s = await start((ctx) => (seen.push(ctx), passed), { before: (x) => (x.rt.decide = (at) => (calls.push(at), gateway)) });
    expect(seen[0]?.decide).toBe(gateway);
    expect(calls).toEqual([{ sessionId: s.id, stepRunId: seen[0]?.stepRunId, projectId: PROJECT_ID }]);
  });
});

describe('kernel/decider — ghi cùng transaction với kết quả bước (T-14-15)', () => {
  it('AC-14-11, INV-16: stage trong run() → đúng một dòng decisions + một decision_made, cùng transaction với step_finished', async () => {
    let during = -1;
    const s = await start((_ctx, stage) => {
      stage();
      during = rows(h as ChatHarness).length; // chưa có transaction: chưa ghi gì
      return passed;
    });
    expect(during).toBe(0);
    const sr = s.h.db.prepare('SELECT id FROM step_runs').get<{ id: string }>()?.id;
    const r = record({ sessionId: s.id, stepRunId: sr ?? '' });
    expect(rows(s.h)).toEqual([{
      id: r.id, session_id: s.id, step_run_id: sr, point: 'step:triage', question_key: 'triage', question_hash: r.questionHash,
      question_json: JSON.stringify(r.question), state_hash: r.stateHash, state_path: r.statePath, truncated: 1, provider: 'jev', profile: 'typesafe',
      model: 'jev-1.14.0', option_seed: 42, answer_json: JSON.stringify(r.answer), label: 'feature', probability: 0.86, confidence: 0.9, threshold: 0.85,
      source: 'jev', error_code: null, latency_ms: 400, input_tokens: 900, output_tokens: 61, subject_type: 'approval', subject_id: APPROVAL, created_at: 123,
      error_status: null, error_request_id: null, error_message: null, cause: null,
    }]);
    expect(decisionEvents(s.h)).toMatchObject([{
      type: 'decision_made', actor: 'system', sessionId: s.id,
      payload: { decisionId: r.id, point: 'step:triage', label: 'feature', probability: 0.86, threshold: 0.85, source: 'jev', model: 'jev-1.14.0' },
    }]);
    expect(batchOf(s)?.slice(0, 2)).toEqual(['decision_made', 'step_finished']);
  });

  it('INV-16: mọi nguồn và lỗi — có cause → decision_escalated {cause}, không cause → decision_made; mỗi dòng đúng một event', async () => {
    const error = { code: 'rate_limited' as const, status: 429, requestId: 'req_1', message: 'quá giới hạn' };
    const s = await start((_ctx, stage) => {
      stage({ id: did(1), source: 'memo' });
      stage({ id: did(2), source: 'default', cause: 'error', error, answer: null, usage: null, subject: null, truncated: false });
      stage({ id: did(3), source: 'jev', cause: 'uncertain', label: null });
      stage({ id: did(4), source: 'human' });
      return { status: 'failed', reason: 'decision_uncertain', findings: [] };
    });
    expect(rows(s.h).map((r) => [r['id'], r['source'], r['error_code'], r['label'], r['answer_json'] === null, r['input_tokens'], r['subject_id'], r['truncated']])).toEqual([
      [did(1), 'memo', null, 'feature', false, 900, APPROVAL, 1],
      [did(2), 'default', 'rate_limited', 'feature', true, null, null, 0],
      [did(3), 'jev', null, null, false, 900, APPROVAL, 1],
      [did(4), 'human', null, 'feature', false, 900, APPROVAL, 1],
    ]);
    expect(rows(s.h).map((r) => [r['error_status'], r['error_request_id'], r['error_message'], r['cause']])).toEqual([
      [null, null, null, null],
      [429, 'req_1', 'quá giới hạn', 'error'],
      [null, null, null, 'uncertain'],
      [null, null, null, null],
    ]);
    expect(decisionEvents(s.h).map((e) => [e.type, e.actor, (e.payload as { decisionId: string }).decisionId, (e.payload as { cause?: string }).cause])).toEqual([
      ['decision_made', 'system', did(1), undefined],
      ['decision_escalated', 'system', did(2), 'error'],
      ['decision_escalated', 'system', did(3), 'uncertain'],
      ['decision_made', 'user', did(4), undefined],
    ]);
    expect(batchOf(s)).toContain('step_finished');
  });

  it('INV-12: nhãn có khoá → event decision_made che khoá', async () => {
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const s = await start((_ctx, stage) => (stage({ label: `ghp_${'a1B2'.repeat(9)}` }), passed));
    expect(decisionEvents(s.h)).toMatchObject([{ type: 'decision_made', payload: { label: '[REDACTED]' } }]);
  });

  it('INV-16: run() ném lỗi sau khi stage → vẫn ghi cùng kết quả failed của bước', async () => {
    const s = await start((_ctx, stage) => {
      stage();
      throw new Error('hỏng');
    });
    expect(s.h.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'internal_error' });
    expect(rows(s.h)).toHaveLength(1);
    expect(batchOf(s)?.slice(0, 2)).toEqual(['decision_made', 'step_finished']);
  });

  it('INV-16: bước trả waiting → ghi trong transaction applyHuman vào waiting', async () => {
    const s = await start((ctx, stage) => (stage({ cause: 'uncertain', label: null }), askHuman(ctx, stage)), { review: reviewPort() });
    expect(s.h.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(rows(s.h)).toHaveLength(1);
    expect(batchOf(s)).toEqual(['decision_escalated', 'session_state']);
  });

  it('INV-16: bước dừng vì cấu hình git bị đổi → quyết định ghi cùng transaction step_finished failed', async () => {
    const pin = { user: 'mui', baseSha: 'b'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', fetchedAt: 1, lfs: false, submodules: false, sparse: ['src'], projectBase: true };
    const worktrees: SessionWorktreePort = {
      create: () => Promise.resolve({ path: 'D:/wt/x', branch: 'aidev/mui/1-x', headSha: pin.baseSha, gitDir: 'C:/repo/.git/worktrees/x', durationMs: 1 }),
      readHead: () => Promise.resolve(pin.baseSha),
      changedFiles: () => Promise.resolve([]),
      captureConfig: () => Promise.resolve({ worktree: 'D:/wt/x', salt: '0'.repeat(32), files: [], modulesDirs: [] }),
      enforceConfig: () => Promise.reject(new Error('không so được')),
    };
    const s = await start(() => passed, {
      worktrees, projectGate: { check: () => Promise.resolve(null), pin: () => Promise.resolve({ blocked: null, pin }) },
      workflows: [WorkflowSchema.parse({
        schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', workspace: 'worktree', input: { request: 'optional' },
        steps: [{ id: 'code', uses: 'agent', with: { role: 'builder', profile: 'workspace-write', prompt: 'làm' } }],
      })],
      agentStep: { ...TEST_AGENT_STEP, run: (ctx) => (decisionLedger((h as ChatHarness).services).stage(record(atOf(ctx))), TEST_AGENT_STEP.run(ctx)) },
    });
    expect(s.h.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'workspace_error' });
    expect(rows(s.h)).toHaveLength(1);
    expect(batchOf(s)?.slice(0, 2)).toEqual(['decision_made', 'step_finished']);
  });

  it('huỷ session khi bước đang chạy → bước không ra kết quả, không ghi gì', async () => {
    const s = await start(async (ctx, stage) => {
      stage();
      await new Promise<void>((r) => ctx.signal.addEventListener('abort', () => r(), { once: true }));
      return passed;
    }, { settle: false });
    await expect.poll(() => s.h.db.prepare('SELECT COUNT(*) AS n FROM step_runs').get<{ n: number }>()?.n).toBe(1);
    await s.h.call('session.cancel', { sessionId: s.id });
    await s.h.settle();
    expect(s.h.row(s.id).state).toBe('cancelled');
    expect(rows(s.h)).toEqual([]);
    expect(decisionEvents(s.h)).toEqual([]);
  });
});

describe('kernel/decider — usage.decision (T-14-07)', () => {
  it('INV-09: stage cộng token vào usage.decision, trừ memo / người trả lời; lượt agent sau đó giữ nguyên usage.decision và không gộp token', async () => {
    const run: Run = (ctx, stage) => {
      const ledger = decisionLedger((h as ChatHarness).services);
      expect(ledger.reserve(ctx.session.id)).toBe('ok');
      stage({ id: did(1) });
      stage({ id: did(2), source: 'default', cause: 'uncertain' }); // hỏi thật, không đủ chắc
      stage({ id: did(3), source: 'memo' });
      stage({ id: did(4), source: 'human' });
      stage({ id: did(5), source: 'default', cause: 'error', usage: null });
      return TEST_AGENT_STEP.run(ctx);
    };
    const s = await start(run, {
      workflows: [WorkflowSchema.parse({
        schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
        steps: [{ id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'làm' } }],
      })],
      agentStep: { ...TEST_AGENT_STEP, run: async (ctx) => run(ctx, (over) => decisionLedger((h as ChatHarness).services).stage(record(atOf(ctx), over))) },
    });
    expect(s.h.row(s.id).state).toBe('succeeded');
    const { usage } = await s.h.call<SessionDetail>('session.get', { sessionId: s.id });
    expect(usage).toMatchObject({ turns: 1, inputTokens: 100, outputTokens: 10, decision: { calls: 1, inputTokens: 1800, outputTokens: 122 } });
    expect(usage.tokens).toBeLessThanOrEqual(110);
  });
});

describe('kernel/decider — rollback (T-14-15)', () => {
  const findings = (write: ReviewWrite): FindingsPort => ({ applyFindings: () => write, selectFeedback: () => () => 'ok', accepted: () => false, stuck: () => false, feedback: () => [] });

  it('INV-16: transaction kết quả bước ném lỗi → không còn dòng decisions, event nào', async () => {
    let inside = -1;
    const s = await start((_ctx, stage) => (stage(), passed), {
      findings: findings((db) => {
        inside = db.prepare('SELECT COUNT(*) AS n FROM decisions').get<{ n: number }>()?.n ?? -1;
        throw new Error('lỗi ghi');
      }),
    });
    expect(inside).toBe(1); // đã ghi trong transaction rồi mới rollback
    expect(s.h.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'internal_error' });
    expect(rows(s.h)).toEqual([]);
    expect(decisionEvents(s.h)).toEqual([]);
    expect(s.h.db.prepare(`SELECT COUNT(*) AS n FROM events WHERE type LIKE 'decision%'`).get()).toMatchObject({ n: 0 });
  });

  it('INV-16: phần ghi finding báo conflict → rollback, rồi ghi đúng một lần cùng kết quả failed internal_error', async () => {
    const s = await start((_ctx, stage) => (stage(), passed), { findings: findings(() => 'conflict') });
    expect(s.h.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'internal_error', resumable: 1 });
    expect(rows(s.h)).toHaveLength(1);
    expect(decisionEvents(s.h)).toHaveLength(1);
    expect(batchOf(s)).toEqual(['decision_made', 'step_finished', 'session_state']);
  });
});

describe('kernel/decider — quyết định của người trong applyHuman (T-14-15)', () => {
  async function waiting() {
    const s = await start(askHuman, { review: reviewPort() });
    const stepRunId = s.h.db.prepare('SELECT id FROM step_runs').get<{ id: string }>()?.id ?? '';
    const at = { sessionId: s.id, stepRunId };
    /** `input.submit` của service-review: ghi approval rồi `recordHuman` → `stage`. */
    const submit = (after: () => 'ok' | 'conflict' = () => 'ok', session: HumanSessionChange = 'queued') =>
      applyHuman(s.h.services, {
        sessionId: s.id, session,
        write: (db) => {
          db.prepare(`UPDATE approvals SET state = 'decided' WHERE id = ?`).run(APPROVAL);
          decisionLedger(s.h.services).stage(record(at, { source: 'human', probability: null }));
          return after();
        },
      });
    return { s, at, submit, stage: () => decisionLedger(s.h.services).stage(record(at)) };
  }

  it('AC-14-11, INV-16: input.submit → dòng source human + decision_made (actor user) cùng transaction waiting → queued', async () => {
    const { s, submit, stage } = await waiting();
    submit();
    expect(rows(s.h)).toMatchObject([{ source: 'human', label: 'feature', probability: null }]);
    expect(batchOf(s)).toEqual(['decision_made', 'session_state']);
    expect(decisionEvents(s.h)[0]?.actor).toBe('user');
    expect(stage).toThrow(/ngoài step run đang chạy/); // bộ đệm đã đóng
  });

  it.each<[string, () => 'ok' | 'conflict', HumanSessionChange]>([
    ['phần ghi báo conflict', () => 'conflict', 'queued'],
    ['phần ghi ném lỗi', () => { throw new Error('hỏng'); }, 'queued'],
    ['chuyển state lỗi sau khi đã ghi', () => 'ok', 'waiting_input'],
  ])('INV-16: applyHuman rollback (%s) → không còn dòng nào, bộ đệm đóng', async (_name, after, session) => {
    const { s, submit, stage } = await waiting();
    expect(() => submit(after, session)).toThrow();
    expect(rows(s.h)).toEqual([]);
    expect(decisionEvents(s.h)).toEqual([]);
    expect(s.h.db.prepare('SELECT state FROM approvals').get()).toMatchObject({ state: 'pending' });
    expect(stage).toThrow(/ngoài step run đang chạy/);
    submit(); // lần sau không kéo theo bản ghi của lần đã rollback
    expect(rows(s.h)).toHaveLength(1);
  });

  it('applyHuman chỉ ghi (bỏ qua finding) khi bước đang chạy → không làm mất bản ghi bước đã stage', async () => {
    const s = await start((ctx, stage) => {
      stage({ id: did(1) });
      applyHuman((h as ChatHarness).services, { sessionId: ctx.session.id, write: () => 'ok' });
      stage({ id: did(2) });
      return passed;
    });
    expect(rows(s.h).map((r) => r['id'])).toEqual([did(1), did(2)]);
  });
});

describe('kernel/decider — stage sai chỗ là lỗi lập trình (T-14-15)', () => {
  it('INV-16: chưa chạy, đã chạy xong, sai session, không step run → ném, không ghi gì', async () => {
    let at = { sessionId: '', stepRunId: '' };
    const errors: unknown[] = [];
    const attempt = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        errors.push((e as Error).message);
      }
    };
    const s = await start((ctx, stage) => {
      at = atOf(ctx);
      attempt(() => stage({ stepRunId: null }));
      attempt(() => stage({ sessionId: did(9) }));
      attempt(() => stage({ stepRunId: did(9) }));
      return passed;
    });
    attempt(() => decisionLedger(s.h.services).stage(record(at)));
    // Phần ghi của applyHuman khi step run đã kết thúc: cũng không có step run đang chạy.
    attempt(() => applyHuman(s.h.services, { sessionId: s.id, write: () => (decisionLedger(s.h.services).stage(record(at)), 'ok') }));
    expect(errors).toHaveLength(5);
    for (const e of errors) expect(e).toMatch(/ngoài step run đang chạy/);
    expect(rows(s.h)).toEqual([]);
  });

  it('bản ghi sai schema, thiếu cả nhãn lẫn cause, hoặc trùng id → ném ngay ở stage; bản ghi đúng vẫn được ghi một lần', async () => {
    const s = await start((_ctx, stage) => {
      const long = { code: 'invalid' as const, status: 422, requestId: null, message: 'x'.repeat(201) };
      expect(() => stage({ id: did(2), error: long })).toThrow();
      expect(() => stage({ id: did(3), label: null })).toThrow(/không có nhãn/);
      stage();
      expect(() => stage()).toThrow(/đã stage/);
      return passed;
    });
    expect(s.h.row(s.id).state).toBe('succeeded');
    expect(rows(s.h).map((r) => r['id'])).toEqual([did(1)]);
  });
});

describe('lần hỏi không có session (F14 R12, T-02-17)', () => {
  const route = (over: Partial<DecisionRecord> = {}): DecisionRecord =>
    record({ sessionId: '', stepRunId: '' }, { sessionId: null, stepRunId: null, statePath: null, subject: null, point: 'workflow.route', ...over });

  it('INV-16, AC-02-21: một dòng và một event trong cùng transaction; transaction hỏng thì không còn gì', async () => {
    const s = await start(() => ({ status: 'passed', output: {} }));
    const { services } = s.h;
    const count = () => s.h.db.prepare("SELECT (SELECT COUNT(*) FROM decisions) AS d, (SELECT COUNT(*) FROM events WHERE type = 'decision_made' AND session_id IS NULL) AS e").get();
    expect(() => services.events.transact((emit) => { writeSessionlessDecision(services, emit, route()); throw new Error('hỏng'); })).toThrow('hỏng');
    expect(count()).toEqual({ d: 0, e: 0 });
    services.events.transact((emit) => writeSessionlessDecision(services, emit, route()));
    expect(count()).toEqual({ d: 1, e: 1 });
  });

  it.each<[string, Partial<DecisionRecord>]>([
    ['điểm khác', { point: 'approval.scope_drift' }],
    ['có session', { sessionId: did(9) }],
    ['có bước', { stepRunId: did(9) }],
    ['có file state', { statePath: 'sessions/x/decisions/y.json' }],
    ['không nhãn, không cause', { label: null }],
  ])('INV-15: %s → không ghi được qua đường này', async (_n, over) => {
    const s = await start(() => ({ status: 'passed', output: {} }));
    const { services } = s.h;
    expect(() => services.events.transact((emit) => writeSessionlessDecision(services, emit, route(over)))).toThrow();
    expect(s.h.db.prepare('SELECT COUNT(*) AS n FROM decisions').get()).toEqual({ n: 0 });
  });
});
