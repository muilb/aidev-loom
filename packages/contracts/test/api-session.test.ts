import { describe, expect, it } from 'vitest';
import {
  ApiErrorSchema,
  QueueReasonSchema,
  SessionDetailSchema,
  SessionTreeOutputSchema,
  TRANSCRIPT_PAGE_MAX,
  chatCommands,
  chatQueries,
  sessionCommands,
  sessionQueries,
  topicEventSchema,
  zodFieldErrors,
  type SessionDetail,
  type SessionNode,
} from '../src/index.ts';

const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const RID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D5';
const HASH = 'a'.repeat(64);

const sampleSession = (over: Partial<SessionDetail> = {}): SessionDetail => ({
  id: SID,
  seq: 1,
  title: 'Hỏi về cấu trúc repo',
  projectId: null,
  parentId: null,
  workflow: { id: 'chat', title: 'Chat', source: 'built-in', hash: HASH },
  request: 'Hỏi về cấu trúc repo',
  params: {},
  state: 'waiting',
  stateReason: null,
  waitingFor: 'input',
  queueReason: null,
  resumable: false,
  currentStepId: 'chat',
  iteration: 1,
  budget: { tokens: 300_000, turns: 40, minutes: null },
  usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  agent: { provider: 'claude', model: 'sonnet' },
  isolationLevel: 'A',
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 2,
  endedAt: null,
  ...over,
});

const node: SessionNode = {
  id: SID,
  seq: 1,
  title: 't',
  workflowId: 'chat',
  workflowTitle: 'Chat',
  state: 'queued',
  waitingFor: null,
  queueReason: { kind: 'slots', running: 2, max: 2 },
  resumable: false,
  childCount: 0,
  needsYouDescendant: false,
  pinned: false,
  archived: false,
  updatedAt: 1,
  branch: null,
  prUrl: null,
};

describe('api session / chat (02 §11, F01–F04 §6)', () => {
  it('AC-02-07: session.create với key lạ → lỗi invalid_input (strict), không bỏ qua im lặng', () => {
    const s = sessionCommands['session.create'].input;
    const ok = s.parse({ workflowId: 'chat', request: 'xin chào' });
    expect(ok.params).toEqual({});
    const r = s.safeParse({ workflowId: 'chat', request: 'x', budgetTokens: 5 });
    expect(r.success).toBe(false);
    if (!r.success) expect(zodFieldErrors(r.error)).toEqual({ budgetTokens: 'unknown' });
    expect(s.safeParse({ workflowId: 'Chat' }).success).toBe(false);
    expect(s.safeParse({ workflowId: 'chat', request: 'x'.repeat(20_001) }).success).toBe(false);
    expect(s.safeParse({ workflowId: 'chat', params: { 'bad key': 1 } }).success).toBe(false);
  });

  it('input.submit: text rỗng / chỉ khoảng trắng bị từ chối', () => {
    const s = sessionCommands['input.submit'].input;
    expect(s.safeParse({ sessionId: SID, text: '   ' }).success).toBe(false);
    expect(s.safeParse({ sessionId: SID, text: 'tiếp' }).success).toBe(true);
  });

  it('chat.setAgent nhận {sessionId, provider, model} (F04 R6)', () => {
    const s = chatCommands['chat.setAgent'].input;
    expect(s.safeParse({ sessionId: SID, provider: 'claude', model: 'opus' }).success).toBe(true);
    expect(s.safeParse({ sessionId: SID, provider: 'Claude', model: 'opus' }).success).toBe(false);
    expect(s.safeParse({ sessionId: SID, provider: 'claude' }).success).toBe(false);
  });

  it('INV-11: transcript ≤ 200 mục / trang, events ≤ 500, chat.list ≤ 100', () => {
    expect(TRANSCRIPT_PAGE_MAX).toBe(200);
    const t = sessionQueries['session.transcript'].input;
    expect(t.parse({ sessionId: SID }).limit).toBe(100);
    expect(t.safeParse({ sessionId: SID, limit: 201 }).success).toBe(false);
    expect(sessionQueries['session.events'].input.safeParse({ sessionId: SID, limit: 501 }).success).toBe(false);
    expect(chatQueries['chat.list'].input.safeParse({ limit: 101 }).success).toBe(false);
  });

  it('session.events: order mặc định asc, nhận desc (mới nhất trước), từ chối giá trị khác', () => {
    const e = sessionQueries['session.events'].input;
    expect(e.parse({ sessionId: SID }).order).toBe('asc');
    expect(e.parse({ sessionId: SID, order: 'desc', cursor: '42' })).toEqual({ sessionId: SID, order: 'desc', cursor: '42', limit: 100 });
    expect(e.safeParse({ sessionId: SID, order: 'newest' }).success).toBe(false);
  });

  it('AC-01-05: mỗi thư mục của session.tree trả tối đa 50 gốc', () => {
    const tree = (n: number) => ({
      chats: 0,
      loose: { roots: [], nextCursor: null },
      projects: [
        {
          project: { id: PID, name: 'web-shop', path: 'D:\\repos\\web shop' },
          health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: true, teamConfigDiffers: false },
          roots: Array.from({ length: n }, () => node),
          nextCursor: 'c2',
        },
      ],
    });
    expect(SessionTreeOutputSchema.safeParse(tree(50)).success).toBe(true);
    expect(SessionTreeOutputSchema.safeParse(tree(51)).success).toBe(false);
    expect(sessionQueries['session.tree'].input.parse({}).filter).toBe('all');
  });

  it('SessionDetail: waiting(input) của chat; prUrl chỉ https', () => {
    expect(SessionDetailSchema.safeParse(sampleSession()).success).toBe(true);
    expect(SessionDetailSchema.safeParse({ ...sampleSession(), extra: 1 }).success).toBe(false);
    const fromPr = { prUrl: 'https://github.com/acme/web/pull/12', number: 12, headSha: 'a'.repeat(40) };
    expect([fromPr, { ...fromPr, headSha: 'x' }, { ...fromPr, configSha: 'b'.repeat(40) }, { ...fromPr, cardId: sampleSession().id }, { ...fromPr, cardId: 'x' }].map((p) => SessionDetailSchema.safeParse({ ...sampleSession(), fromPr: p }).success)).toEqual([true, false, false, true, false]);
    expect(SessionDetailSchema.safeParse(sampleSession({ stateReason: 'interrupted', state: 'failed', waitingFor: null })).success).toBe(true);
    const prOk = { ...node, prUrl: 'https://github.com/o/r/pull/1' };
    const prBad = { ...node, prUrl: 'javascript:alert(1)' };
    const tree = (n: SessionNode) => ({ chats: 1, loose: { roots: [n], nextCursor: null }, projects: [] });
    expect(SessionTreeOutputSchema.safeParse(tree(prOk)).success).toBe(true);
    expect(SessionTreeOutputSchema.safeParse(tree(prBad)).success).toBe(false);
  });

  it('AC-16-14 (F16 R20): node cây mang stateReason / resumable như SessionDetail; resumable bắt buộc (F01 §6)', () => {
    const tree = (n: SessionNode) => ({ chats: 0, loose: { roots: [n], nextCursor: null }, projects: [] });
    const interrupted = { ...node, state: 'failed' as const, waitingFor: null, stateReason: 'interrupted' as const, resumable: true };
    expect(SessionTreeOutputSchema.safeParse(tree(interrupted)).success).toBe(true);
    expect(SessionTreeOutputSchema.safeParse(tree({ ...node, children: [{ ...interrupted, stateReason: null, resumable: false }] })).success).toBe(true);
    expect(SessionTreeOutputSchema.safeParse(tree(node)).success).toBe(true);
    const { resumable: _r, ...noFlag } = node;
    expect(SessionTreeOutputSchema.safeParse(tree(noFlag as never)).success).toBe(false);
    expect(SessionTreeOutputSchema.safeParse(tree({ ...interrupted, stateReason: 'bị gián đoạn' as never })).success).toBe(false);
    expect(SessionTreeOutputSchema.safeParse(tree({ ...interrupted, resumable: 'true' as never })).success).toBe(false);
    // cùng tên, cùng kiểu với SessionDetail để banner và màn chi tiết khớp nhau
    expect(SessionDetailSchema.shape.stateReason.safeParse('interrupted').success).toBe(true);
  });

  it('topic event: sessions, session:<id>, slots, approvals', () => {
    expect(topicEventSchema('sessions').safeParse({ type: 'session_upsert', projectId: null, parentId: null, node }).success).toBe(true);
    const tr = { type: 'transcript', entries: [{ id: 'e1', stepRunId: RID, turn: 1, ts: 1, item: { type: 'text', text: 'hi' } }] };
    expect(topicEventSchema(`session:${SID}`).safeParse(tr).success).toBe(true);
    expect(topicEventSchema(`session:${SID}`).safeParse({ type: 'session', session: sampleSession() }).success).toBe(true);
    const user = { ...tr, entries: [{ ...tr.entries[0], item: { type: 'user', text: 'câu hỏi' } }] };
    expect(topicEventSchema(`session:${SID}`).safeParse(user).success).toBe(true);
    expect(topicEventSchema('slots').safeParse({ type: 'slots', running: 2, maxParallel: 2, queued: 1, providers: [] }).success).toBe(true);
    expect(topicEventSchema('slots').safeParse({ type: 'slots', running: 2, maxParallel: 9, queued: 1, providers: [] }).success).toBe(false);
    expect(topicEventSchema('approvals').safeParse({ type: 'approvals', pending: 0 }).success).toBe(true);
  });
});

describe('budget do người đặt (F02 §6, F04 R9)', () => {
  it('AC-04-10: tăng budget khi chat chạm trần đi qua session.resume({sessionId, budget})', () => {
    const s = sessionCommands['session.resume'].input;
    expect(s.safeParse({ sessionId: SID, budget: { tokens: 600_000 } }).success).toBe(true);
    expect(s.safeParse({ sessionId: SID, budget: {} }).success).toBe(false);
    expect(s.safeParse({ sessionId: SID, budget: { tokens: 0 } }).success).toBe(false);
    expect(s.safeParse({ sessionId: SID, budget: { tokens: 1, cost: 1 } }).success).toBe(false);
  });

  it('session.create nhận budget? {tokens?, turns?, minutes?}', () => {
    const s = sessionCommands['session.create'].input;
    expect(s.safeParse({ workflowId: 'chat', request: 'x', budget: { tokens: 100_000, minutes: 30 } }).success).toBe(true);
    expect(s.safeParse({ workflowId: 'chat', request: 'x', budget: { minutes: null } }).success).toBe(false);
  });
});

describe('lỗi trust_required (02 §13, F12 R2b)', () => {
  const cmd = { kind: 'check.run' as const, name: 'unit', run: 'pnpm test', file: '.aidev/checks.yaml' };
  const trust = { projectId: PID, added: [], changed: [{ before: cmd, after: { ...cmd, run: 'pnpm test --all' } }], removed: [] };
  it('F12 R2b: trust_required kèm {projectId, added, changed, removed}; mã khác không có trust', () => {
    expect(ApiErrorSchema.safeParse({ code: 'trust_required', message: 'm', trust }).success).toBe(true);
    expect(ApiErrorSchema.safeParse({ code: 'trust_required', message: 'm' }).success).toBe(false);
    expect(ApiErrorSchema.safeParse({ code: 'conflict', message: 'm', trust }).success).toBe(false);
  });
});

describe('lý do chờ khoá exclusive của check (F08 R2b, F01 R6)', () => {
  const reason = { kind: 'exclusive_check' as const, check: 'e2e', sessionSeq: 12 };
  it('F08 R2b: `exclusive_check` mang tên check và số session đang giữ khoá; session `running` trả được lý do này', () => {
    expect(SessionDetailSchema.safeParse(sampleSession({ state: 'running', queueReason: reason })).success).toBe(true);
    expect(QueueReasonSchema.safeParse({ kind: 'exclusive_check', check: 'e2e' }).success).toBe(false);
    expect(QueueReasonSchema.safeParse({ ...reason, sessionSeq: null }).success).toBe(true); // Self-test giữ khoá
    for (const sessionSeq of [0, -1, 1.5, '12']) expect(QueueReasonSchema.safeParse({ ...reason, sessionSeq }).success, String(sessionSeq)).toBe(false);
  });
});
