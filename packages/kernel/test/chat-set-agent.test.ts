// T-04-15: `chat.setAgent` (F04 R6) — đổi model cùng provider giữ phiên SDK; khác provider → phiên mới + trích đoạn.
import type { AgentRef, SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { registerChatHandlers } from '../src/chat/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply, scriptedProvider } from './helpers/fake-agent.ts';
import type { AgentResolution } from '../src/session/index.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

/** resolveAgent giả: theo spec nếu có; provider `blocked` → bỏ qua với lý do `not_logged_in`. */
function resolve(_role: string, ctx: { spec?: unknown }): AgentResolution {
  const spec = ctx.spec as AgentRef | undefined;
  if (!spec) return { ok: true, ref: { provider: 'fake', model: 'fake-large' }, skipped: [], rest: [] };
  if (spec.provider === 'blocked') return { ok: false, skipped: [{ ref: spec, reason: 'not_logged_in' }] };
  return { ok: true, ref: { provider: spec.provider, model: spec.model === 'small' ? 'fake-small' : spec.model }, skipped: [], rest: [] };
}

const other = scriptedProvider('other');
const setAgent = (sessionId: string, provider: string, model: string) =>
  ch.call<{ session: SessionDetail }>('chat.setAgent', { sessionId, provider, model });
const events = (type: string) => ch.committed.filter((e) => e.type === type);

function harness() {
  ch = chatHarness({ resolve, providers: [scriptedProvider('fake'), other], register: (h) => registerChatHandlers(h.router) });
  return ch;
}

describe('kernel/chat — chat.setAgent (T-04-15)', () => {
  it('AC-04-07: đổi model cùng provider → lượt sau chạy model mới, cùng phiên SDK, có chat_agent_changed, không có chat_context_reset', async () => {
    harness();
    const fake = ch.rt.providers.get('fake') as ReturnType<typeof scriptedProvider>;
    fake.push(() => reply('một', { sdk: 'sdk-A' }), () => reply('hai', { sdk: 'sdk-A', total: { input: 300, output: 20 } }));
    const s = await ch.create('a');
    await ch.settle();
    const { session } = await setAgent(s.id, 'fake', 'small');
    expect(session.agent).toEqual({ provider: 'fake', model: 'fake-small' });
    await ch.submit(s.id, 'b');
    await ch.settle();
    expect(fake.inputs[1]).toMatchObject({ model: 'fake-small', resumeSessionId: 'sdk-A', prompt: 'b' });
    expect(events('chat_agent_changed')).toEqual([
      expect.objectContaining({ actor: 'user', payload: { from: { provider: 'fake', model: 'fake-large' }, to: { provider: 'fake', model: 'fake-small' } } }),
    ]);
    expect(events('chat_context_reset')).toEqual([]);
  });

  it('AC-04-07: đổi sang provider khác → phiên mới, prompt có trích đoạn, có cả chat_agent_changed và chat_context_reset', async () => {
    harness();
    const fake = ch.rt.providers.get('fake') as ReturnType<typeof scriptedProvider>;
    fake.push(() => reply('một', { sdk: 'sdk-A' }));
    const s = await ch.create('câu 1');
    await ch.settle();
    await setAgent(s.id, 'other', 'fake-large');
    await ch.submit(s.id, 'câu 2');
    await ch.settle();
    expect(other.inputs.at(-1)).not.toHaveProperty('resumeSessionId');
    expect(other.inputs.at(-1)?.prompt).toMatch(/<user>câu 1<\/user>\n<assistant agent="fake\/fake-large">một<\/assistant>[\s\S]*câu 2$/);
    expect(events('chat_agent_changed')).toHaveLength(1);
    expect(events('chat_context_reset').map((e) => e.payload)).toEqual([expect.objectContaining({ reason: 'provider_changed' })]);
  });

  it('AC-04-07: đổi provider rồi đổi lại → trích đoạn ghi đúng agent đã viết từng câu trả lời, kể cả đổi model cùng provider (T-04-32)', async () => {
    harness();
    const fake = ch.rt.providers.get('fake') as ReturnType<typeof scriptedProvider>;
    fake.push(() => reply('mình là large', { sdk: 'sdk-A' }), () => reply('mình là small', { sdk: 'sdk-A', total: { input: 300, output: 20 } }));
    other.push(() => reply('mình là other', { sdk: 'sdk-O' }));
    const s = await ch.create('câu 1');
    await ch.settle();
    const say = async (text: string, provider: string, model: string) => {
      await setAgent(s.id, provider, model);
      await ch.submit(s.id, text);
      await ch.settle();
    };
    await say('câu 2', 'fake', 'small');
    await say('câu 3', 'other', 'fake-large');
    await say('câu 4', 'fake', 'fake-large');
    const prompt = fake.inputs.at(-1)?.prompt ?? '';
    expect(fake.inputs.at(-1)).not.toHaveProperty('resumeSessionId');
    expect([...prompt.matchAll(/<user>([^<]*)<\/user>\n<assistant agent="([^"]*)">([^<]*)</g)].map((m) => m.slice(1))).toEqual([
      ['câu 1', 'fake/fake-large', 'mình là large'], ['câu 2', 'fake/fake-small', 'mình là small'], ['câu 3', 'other/fake-large', 'mình là other'],
    ]);
    // Câu dẫn nói rõ: câu trả lời của agent khác không phải của agent đang chạy.
    expect(prompt.split('\n')[0]).toMatch(/names the agent \(provider\/model\) that wrote it\. When that is not you, the answer is not yours/);
  });

  it('provider không dùng được → validation_failed kèm lý do; agent giữ nguyên', async () => {
    harness();
    const s = await ch.create('a');
    await ch.settle();
    await expect(setAgent(s.id, 'blocked', 'x')).rejects.toMatchObject({
      error: { code: 'validation_failed', agentErrors: { assistant: [{ reason: 'not_logged_in' }] } },
    });
    expect(events('chat_agent_changed')).toEqual([]);
  });

  it('AC-06-18, INV-04: session tạo khi chưa cho provider không ép được phạm vi đọc → đổi sang nó bị từ chối ngay, dù cài đặt nay đã bật; cho từ lúc tạo thì đổi được', async () => {
    const codex = scriptedProvider('codex');
    codex.manifest.capabilities.readScope = 'none';
    ch = chatHarness({ resolve, providers: [scriptedProvider('fake'), codex], register: (h) => registerChatHandlers(h.router) });
    const at = (allowUnscoped: boolean) => () => Promise.resolve({ readScope: 'worktree' as const, readAllow: [], ...(allowUnscoped ? { allowUnscoped } : {}) });
    ch.rt.readScope = at(false);
    const s = await ch.create('a');
    await ch.settle();
    ch.rt.readScope = at(true);
    await expect(setAgent(s.id, 'codex', 'fake-large')).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'agent_unavailable', agentErrors: { assistant: [{ ref: { provider: 'codex', model: 'fake-large' }, reason: 'read_scope' }] } },
    });
    await expect(setAgent(s.id, 'khong-co', 'x')).rejects.toMatchObject({ error: { agentErrors: { assistant: [{ reason: 'unknown_provider' }] } } });
    expect(events('chat_agent_changed')).toEqual([]);

    const later = await ch.create('b');
    await ch.settle();
    expect((await setAgent(later.id, 'codex', 'fake-large')).session.agent).toEqual({ provider: 'codex', model: 'fake-large' });
    await ch.submit(later.id, 'c');
    await ch.settle();
    expect(codex.inputs).toHaveLength(1);
    // Tắt cờ → lượt kế tiếp không chạy.
    ch.rt.readScope = at(false);
    await ch.submit(later.id, 'd');
    await ch.settle();
    expect(codex.inputs).toHaveLength(1);
  });

  it('chọn lại đúng agent hiện tại → không có event; chat đã huỷ → conflict', async () => {
    harness();
    const s = await ch.create('a');
    await ch.settle();
    await setAgent(s.id, 'fake', 'fake-large');
    expect(events('chat_agent_changed')).toEqual([]);
    await ch.call('session.cancel', { sessionId: s.id });
    await expect(setAgent(s.id, 'fake', 'small')).rejects.toMatchObject({ error: { code: 'conflict' } });
  });
});
