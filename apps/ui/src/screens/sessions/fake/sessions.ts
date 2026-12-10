// Session giả đúng schema `SessionDetail` (engine giả, dev + test của màn Sessions).
import { CHAT_WORKFLOW_ID, type SessionDetail } from '@aidev/contracts';
import { fakeId } from './transcript.ts';

export interface FakeSessionOpts extends Partial<SessionDetail> {
  /** Session chat (workflow `chat`). */
  chat?: boolean;
  /** Số thứ tự để sinh id / seq. */
  n?: number;
}

const HASH = 'a'.repeat(64);
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

export function fakeSession({ chat = false, n = 1, ...patch }: FakeSessionOpts = {}): SessionDetail {
  return {
    id: fakeId(1000 + n),
    seq: n,
    title: chat ? `Chat ${n}` : `Session ${n}`,
    projectId: null,
    parentId: null,
    workflow: chat
      ? { id: CHAT_WORKFLOW_ID, title: 'Chat', source: 'built-in', hash: HASH }
      : { id: 'feature', title: 'Tính năng mới', source: 'built-in', hash: HASH },
    request: chat ? null : 'Thêm validate email',
    params: {},
    state: 'running',
    stateReason: null,
    waitingFor: null,
    queueReason: null,
    resumable: false,
    currentStepId: null,
    iteration: 1,
    budget: { tokens: 300_000, turns: 40, minutes: null },
    usage: { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    agent: { provider: 'claude', model: 'sonnet' },
    isolationLevel: 'A',
    pinned: false,
    archived: false,
    createdAt: T0,
    updatedAt: T0,
    endedAt: null,
    ...patch,
  };
}
