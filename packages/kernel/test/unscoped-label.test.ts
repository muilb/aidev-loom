// T-06-50: engine điền cờ nhãn cảnh báo "provider này không bị giới hạn đọc" (AC-06-18): `turn.unscoped` ở mục mở lượt của
// transcript (tính lúc mở lượt) và `SessionDetail.agentUnscoped` (agent hiện tại, theo phạm vi đọc lúc tạo session).
import type { AgentRef, SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { registerChatHandlers } from '../src/chat/index.ts';
import { listTurnFiles, readTurn } from '../src/runner/index.ts';
import type { AgentResolution, ReadScopeInfo } from '../src/session/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { scriptedProvider } from './helpers/fake-agent.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

function resolve(_role: string, ctx: { spec?: unknown }): AgentResolution {
  const spec = ctx.spec as AgentRef | undefined;
  return { ok: true, ref: spec ? { provider: spec.provider, model: spec.model } : { provider: 'fake', model: 'fake-large' }, skipped: [], rest: [] };
}

function setup(scope: ReadScopeInfo) {
  const codex = scriptedProvider('codex');
  codex.manifest.capabilities.readScope = 'none';
  ch = chatHarness({ resolve, providers: [scriptedProvider('fake'), codex], register: (h) => registerChatHandlers(h.router) });
  ch.rt.readScope = () => Promise.resolve(scope);
}

const setAgent = async (sessionId: string, provider: string) =>
  (await ch.call<{ session: SessionDetail }>('chat.setAgent', { sessionId, provider, model: 'fake-large' })).session;
const detail = (sessionId: string) => ch.call<SessionDetail>('session.get', { sessionId });
/** Cờ `unscoped` của các mục mở lượt, theo thứ tự lượt. */
const turnFlags = (sessionId: string) =>
  listTurnFiles(ch.rt.home, sessionId).flatMap((f) => readTurn(f).flatMap((e) => (e.item.type === 'turn' ? [e.item.unscoped ?? null] : [])));

describe('kernel — cờ nhãn provider không bị giới hạn đọc (T-06-50, AC-06-18)', () => {
  it('AC-06-18: worktree + allowUnscoped → lượt Codex và header mang cờ; provider ép được thì không', async () => {
    setup({ readScope: 'worktree', readAllow: [], allowUnscoped: true });
    const s = await ch.create('a');
    await ch.settle();
    expect(await detail(s.id)).not.toHaveProperty('agentUnscoped');
    expect((await setAgent(s.id, 'codex')).agentUnscoped).toBe(true);
    expect((await detail(s.id)).agentUnscoped).toBe(true);
    await ch.submit(s.id, 'b');
    await ch.settle();
    expect(turnFlags(s.id)).toEqual([null, true]);
    expect(await setAgent(s.id, 'fake')).not.toHaveProperty('agentUnscoped');
    await ch.submit(s.id, 'c');
    await ch.settle();
    expect(turnFlags(s.id)).toEqual([null, true, null]);
  });

  it('AC-06-18: phạm vi unrestricted → Codex chạy nhưng không có nhãn ở lượt lẫn header', async () => {
    setup({ readScope: 'unrestricted', readAllow: [], allowUnscoped: true });
    const s = await ch.create('a');
    await ch.settle();
    expect(await setAgent(s.id, 'codex')).not.toHaveProperty('agentUnscoped');
    await ch.submit(s.id, 'b');
    await ch.settle();
    expect(turnFlags(s.id)).toEqual([null, null]);
    expect(await detail(s.id)).not.toHaveProperty('agentUnscoped');
  });
});
