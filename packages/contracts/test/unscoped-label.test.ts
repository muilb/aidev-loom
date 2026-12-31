// T-06-50: trường cho nhãn cảnh báo "provider này không bị giới hạn đọc" (AC-06-18 phần UI) ở Settings › Agent
// (`agents.resolve`), Xem trước (`workflow.preview.agents`), thẻ lượt (item `turn` của transcript) và header session.
import { describe, expect, it } from 'vitest';
import {
  AgentResolutionSchema,
  AgentsResolveOutputSchema,
  SessionDetailSchema,
  TranscriptEntrySchema,
  WorkflowPreviewSchema,
  type AgentResolution,
  type SessionDetail,
} from '../src/index.ts';

const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const HASH = 'a'.repeat(64);
const CODEX = { provider: 'codex', model: 'gpt-5-codex' };

const resolution = (over: Partial<AgentResolution> = {}): AgentResolution => ({
  role: 'reviewer',
  base: 'reviewer',
  selected: CODEX,
  skipped: [],
  remaining: [{ provider: 'claude', model: 'claude-opus-4-1' }],
  ...over,
});

const session = (over: Partial<SessionDetail> = {}): SessionDetail => ({
  id: SID, seq: 1, title: 'Review', projectId: SID, parentId: null,
  workflow: { id: 'review', title: 'Review', source: 'built-in', hash: HASH },
  request: null, params: {}, state: 'running', stateReason: null, waitingFor: null, queueReason: null, resumable: false,
  currentStepId: 'review', iteration: 1, budget: { tokens: 300_000, turns: 40, minutes: 60 },
  usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  agent: CODEX, isolationLevel: 'A', pinned: false, archived: false, createdAt: 1, updatedAt: 2, endedAt: null,
  ...over,
});

const preview = (agents: unknown[]) => ({
  steps: [{ id: 'review', uses: 'agent', skipped: false, auto: false, when: null, onFail: 'stop' }],
  agents,
  budget: { tokens: 1_000_000, turns: 100, minutes: 60 },
  budgetCap: { tokens: 2_000_000, turns: 200, minutes: 240 },
  isolationLevel: 'A',
  decisions: 'off',
  base: null,
  warnings: [],
  teamRestrictions: null,
});

const turnEntry = (item: unknown) => ({ id: 't1', stepRunId: SID, turn: 1, ts: 1, item });

describe('T-06-50: nhãn cảnh báo provider không bị giới hạn đọc (AC-06-18 phần UI)', () => {
  it('F07 R5 (T-07-14): `reviewer` là khoá `<bước>#<thứ tự>`, không bắt buộc; sai dạng → từ chối', () => {
    expect(AgentResolutionSchema.parse(resolution({ reviewer: 'soat#2' })).reviewer).toBe('soat#2');
    for (const reviewer of ['soat', 'soat#0', '#1', '']) expect(AgentResolutionSchema.safeParse(resolution({ reviewer })).success, reviewer).toBe(false);
  });

  it('AC-06-18: Settings › Agent và Xem trước nhận `unscoped: true` ở mục được chọn; bản cũ không có trường vẫn hợp lệ', () => {
    expect(AgentResolutionSchema.safeParse(resolution({ unscoped: true })).success).toBe(true);
    expect(AgentResolutionSchema.safeParse(resolution()).success).toBe(true);
    expect(AgentsResolveOutputSchema.safeParse({ roles: [resolution({ unscoped: true })] }).success).toBe(true);
    expect(WorkflowPreviewSchema.safeParse(preview([resolution({ unscoped: true })])).success).toBe(true);
    expect(WorkflowPreviewSchema.safeParse(preview([resolution()])).success).toBe(true);
  });

  it('AC-06-18: `unscoped` chỉ nhận `true`, và chỉ khi có mục được chọn', () => {
    expect(AgentResolutionSchema.safeParse({ ...resolution(), unscoped: false }).success).toBe(false);
    const none = AgentResolutionSchema.safeParse(resolution({ selected: null, remaining: [], unscoped: true }));
    expect(none.success).toBe(false);
    expect(none.error?.issues[0]?.path).toEqual(['unscoped']);
    expect(WorkflowPreviewSchema.safeParse(preview([resolution({ selected: null, remaining: [], unscoped: true })])).success).toBe(false);
    expect(AgentResolutionSchema.safeParse(resolution({ selected: null, remaining: [] })).success).toBe(true);
  });

  it('AC-06-18: thẻ lượt — item `turn` nhận `unscoped: true`; transcript cũ không có trường vẫn đọc được', () => {
    expect(TranscriptEntrySchema.safeParse(turnEntry({ type: 'turn', agent: CODEX, unscoped: true })).success).toBe(true);
    expect(TranscriptEntrySchema.safeParse(turnEntry({ type: 'turn', agent: CODEX })).success).toBe(true);
    expect(TranscriptEntrySchema.safeParse(turnEntry({ type: 'turn', agent: CODEX, unscoped: false })).success).toBe(false);
    expect(TranscriptEntrySchema.safeParse(turnEntry({ type: 'user', text: 'x', unscoped: true })).success).toBe(false);
  });

  it('AC-06-18: header session — `agentUnscoped: true` chỉ khi có `agent`; bản cũ không có trường vẫn hợp lệ', () => {
    expect(SessionDetailSchema.safeParse(session({ agentUnscoped: true })).success).toBe(true);
    expect(SessionDetailSchema.safeParse(session()).success).toBe(true);
    expect(SessionDetailSchema.safeParse({ ...session(), agentUnscoped: false }).success).toBe(false);
    const none = SessionDetailSchema.safeParse(session({ agent: null, agentUnscoped: true }));
    expect(none.success).toBe(false);
    expect(none.error?.issues[0]?.path).toEqual(['agentUnscoped']);
  });
});
