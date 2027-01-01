// T-15-31: `on_fail: ignore` trong một workflow người dùng tự viết, trên engine thật + git thật, provider giả.
import { describe, expect, it } from 'vitest';
import { type Agent, agentStep, checkStep, checksYaml, commitStep, type Reply, scenario, type Turn } from './check-scenario.ts';

/** Bước phụ: viết một đoạn tóm tắt cho người đọc, hỏng thì thôi. */
const tomTat = { id: 'tom-tat', uses: 'agent', with: { role: 'planner', profile: 'none', memory: 'off', prompt: 'tóm tắt' }, on_fail: 'ignore' };
const write: Agent = (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined);
const start = (steps: readonly object[], reply: (t: Turn) => Reply, dbOnDisk = false) => scenario({
  files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }), workflows: { rieng: steps }, dbOnDisk, agent: write,
  say: (t) => (t.step === 'tom-tat' ? reply(t) : undefined),
});

describe('on_fail: ignore trong workflow tự viết', { timeout: 120_000 }, () => {
  it.each<[string, Reply, string]>([
    ['hết hạn mức', { text: '', fail: 'quota' }, 'agent_quota'],
    ['mất đăng nhập', { text: '', fail: 'auth' }, 'provider_auth'],
    ['hết giờ', { text: '', fail: 'timeout' }, 'step_failed'],
    ['tiến trình AI chết', { text: '', died: true }, 'internal_error'],
  ])('T-15-31: bước phụ ở giữa %s → commit và check vẫn chạy, session xong', async (_n, reply, reason) => {
    const s = await start([agentStep(), tomTat, commitStep(), checkStep(['unit'])], () => reply);
    const x = await s.create('rieng');
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect([x.states('tom-tat'), x.states('commit'), x.states('test')]).toEqual([[`1:failed:${reason}`], ['1:passed'], ['1:passed']]);
  });

  it('T-15-31: bước phụ ở cuối hết hạn mức → session vẫn xong', async () => {
    const s = await start([agentStep(), commitStep(), tomTat], () => ({ text: '', fail: 'quota' }));
    const x = await s.create('rieng');
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.states('tom-tat')).toEqual(['1:failed:agent_quota']);
  });

  it('T-15-31: người dùng huỷ giữa bước phụ → session huỷ, bước sau không chạy', async () => {
    const s = await start([agentStep(), tomTat, commitStep()], () => ({ text: '', hang: true }));
    const x = await s.create('rieng');
    await expect.poll(() => s.turns.filter((t) => t.step === 'tom-tat').length, { timeout: 60_000 }).toBe(1);
    await s.call('command', 'session.cancel', { sessionId: x.id });
    expect(await x.settled(), s.errors.join('; ')).toBe('cancelled');
    expect(x.states('commit')).toEqual([]);
  });

  it('app đóng lúc bước phụ đang chạy → session dừng như mọi bước, Tiếp tục thì chạy lại bước đó', async () => {
    const s = await start([agentStep(), commitStep(), tomTat], (t) => (t.attempt === 1 ? { text: '', hang: true } : { text: 'xong' }), true);
    const { id } = await s.create('rieng');
    await expect.poll(() => s.turns.filter((t) => t.step === 'tom-tat').length, { timeout: 60_000 }).toBe(1);
    const x = s.reopen(id);
    expect(x.session()).toEqual({ state: 'failed', reason: 'interrupted', resumable: 1 });
    await s.call('command', 'session.resume', { sessionId: id });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.states('tom-tat')).toEqual(['1:failed:interrupted', '2:passed']);
  });
});
