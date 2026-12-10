import fs from 'node:fs';
import { ApiFailure } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { chatState, latestStepRun, listTurnFiles, readTurn } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

const leases = () => ch.db.prepare('SELECT COUNT(*) AS n FROM leases').get<{ n: number }>()?.n;

describe('kernel/runner — chat nhiều lượt (T-04-10)', () => {
  it('AC-04-02: giữa hai lượt session ở waiting(input), không giữ slot; input.submit → lượt sau tiếp tục phiên SDK', async () => {
    ch = chatHarness();
    ch.fake.push(() => reply('chào bạn', { sdk: 'sdk-A', total: { input: 100, output: 10 } }));
    ch.fake.push(() => reply('logout ở đây', { sdk: 'sdk-A', total: { input: 250, output: 30, cacheRead: 100 } }));
    const s = await ch.create('giải thích đăng nhập', { projectId: PROJECT_ID });
    await ch.settle();
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    expect(leases()).toBe(0);
    expect(ch.engine.scheduler.slots()).toMatchObject({ running: 0, queued: 0 });
    expect(ch.fake.inputs[0]).toMatchObject({ prompt: 'giải thích đăng nhập', profile: 'read-only', cwd: 'C:/repo/web-shop', persistSession: true });
    expect(ch.fake.inputs[0]).not.toHaveProperty('resumeSessionId');

    const queued = await ch.submit(s.id, 'còn logout?');
    expect(queued.state).toBe('queued');
    await ch.settle();
    expect(ch.fake.inputs[1]).toMatchObject({ prompt: 'còn logout?', resumeSessionId: 'sdk-A' });
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    // 02 §5: lượt 2 = session_total − mốc lượt 1 → input 150, output 20, cache đọc 100
    expect(ch.row(s.id).usage).toMatchObject({ turns: 2, inputTokens: 250, outputTokens: 30, cacheReadTokens: 100, tokens: 110 + 150 - 90 + 20 });
    const sr = latestStepRun(ch.db, s.id, 'chat');
    expect(chatState(sr)).toMatchObject({ turns: 2, pendingInput: null, lastFinalText: 'logout ở đây', sdk: { provider: 'fake', sessionId: 'sdk-A', baseline: { input: 250 } } });
    expect(sr?.state).toBe('running');
  });

  it('transcript JSONL theo lượt: mở lượt, tin người dùng, event agent; agent_turns + event agent_turn', async () => {
    ch = chatHarness();
    const s = await ch.create('xin chào');
    await ch.settle();
    const files = listTurnFiles(ch.rt.home, s.id);
    expect(files).toHaveLength(1);
    const items = readTurn(files[0] ?? { stepRunId: '', turn: 0, file: '' }).map((e) => e.item.type);
    expect(items).toEqual(['turn', 'user', 'text', 'usage', 'usage', 'done']);
    expect(ch.fake.inputs[0]).toMatchObject({ profile: 'none' });
    expect(fs.existsSync(ch.fake.inputs[0]?.cwd ?? '')).toBe(true);
    const turns = ch.db.prepare('SELECT provider, model, sdk_session_id AS sdk, input_tokens AS i FROM agent_turns').all();
    expect(turns).toEqual([{ provider: 'fake', model: 'fake-large', sdk: 'sdk-fake', i: 100 }]);
    expect(ch.committed.map((e) => e.type)).toEqual(['session_created', 'session_state', 'step_started', 'agent_turn', 'session_state']);
    const pushed = ch.published.filter((p) => p.topic === `session:${s.id}`).flatMap((p) => p.events as { type: string }[]);
    expect(pushed.some((e) => e.type === 'transcript')).toBe(true);
  });

  it('input.submit khi session không chờ tin nhắn → conflict', async () => {
    ch = chatHarness();
    const s = await ch.create('a');
    await expect(ch.submit(s.id, 'x')).rejects.toBeInstanceOf(ApiFailure);
    await ch.settle();
    await ch.submit(s.id, 'b');
    await expect(ch.submit(s.id, 'c')).rejects.toThrow(/conflict/);
    await ch.settle();
  });

  it('lỗi lượt chat (auth) → failed: agent_auth, resumable; step run hội thoại vẫn mở', async () => {
    ch = chatHarness();
    ch.fake.push(() => [{ type: 'usage', scope: 'call', input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }, { type: 'error', code: 'auth', message: 'login', retryable: false }]);
    const s = await ch.create('a');
    await ch.settle();
    expect(ch.row(s.id)).toMatchObject({ state: 'failed', stateReason: 'agent_auth', resumable: 1 });
    expect(latestStepRun(ch.db, s.id, 'chat')?.state).toBe('running');
    expect(ch.db.prepare('SELECT error_code AS e FROM agent_turns').get()).toEqual({ e: 'auth' });
  });
});
