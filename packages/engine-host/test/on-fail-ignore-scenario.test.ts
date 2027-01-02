// T-15-31: `on_fail: ignore` trong một workflow người dùng tự viết, trên engine thật + git thật, provider giả.
import type { StepView } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type Agent, agentStep, checkStep, checksYaml, commitStep, git, type Reply, scenario, type Turn } from './check-scenario.ts';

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

  it('app đóng lúc bước phụ đang chạy mà còn bước chính → session dừng như mọi bước, Tiếp tục thì chạy lại bước đó', async () => {
    const s = await start([agentStep(), tomTat, commitStep()], (t) => (t.attempt === 1 ? { text: '', hang: true } : { text: 'xong' }), true);
    const { id } = await s.create('rieng');
    await expect.poll(() => s.turns.filter((t) => t.step === 'tom-tat').length, { timeout: 60_000 }).toBe(1);
    const x = s.reopen(id);
    expect(x.session()).toEqual({ state: 'failed', reason: 'interrupted', resumable: 1 });
    await s.call('command', 'session.resume', { sessionId: id });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect([x.states('tom-tat'), x.states('commit')]).toEqual([['1:failed:interrupted', '2:passed'], ['1:passed']]);
  });

  /** Chạy tới khi bước phụ đang đứng giữa chừng. */
  async function hanging(steps: readonly object[]) {
    const s = await start(steps, () => ({ text: '', hang: true }), true);
    const made = await s.create('rieng');
    await expect.poll(() => s.turns.filter((t) => t.step === 'tom-tat').length, { timeout: 60_000 }).toBe(1);
    const cutShort = async () => (await s.call<{ items: StepView[] }>('query', 'session.steps', { sessionId: made.id })).items.flatMap((v) => (v.cutShort ? [v.stepId] : []));
    return { ...s, made, cutShort };
  }

  it('T-15-45: app đóng lúc bước phụ đang chạy, mọi bước chính đã xong → session xong, không gọi AI lại; dải bước nói bước nào chưa chạy', async () => {
    const s = await hanging([agentStep(), commitStep(), tomTat, { ...tomTat, id: 'them' }]);
    const x = s.reopen(s.made.id);
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.session()).toMatchObject({ resumable: 0 });
    expect([x.states('commit'), x.states('tom-tat'), x.states('them')]).toEqual([['1:passed'], ['1:failed:interrupted'], []]);
    expect(await s.cutShort()).toEqual(['tom-tat', 'them']);
    expect(x.events('session_state').at(-1)).toEqual({ from: 'running', to: 'succeeded', cause: 'recover' });
    expect(s.turns.map((t) => t.step)).toEqual(['code', 'tom-tat']);
  });

  it('T-15-45, INV-21: bước phụ đã đổi cấu hình git rồi app mới đóng → vẫn so và khôi phục, session dừng để người xem', async () => {
    const s = await hanging([agentStep(), commitStep(), tomTat]);
    git(s.repo, 'config', 'core.hooksPath', 'hook-la');
    const x = s.reopen(s.made.id);
    expect(await x.settled(), s.errors.join('; ')).toBe('failed:workspace_error');
    expect(x.states('tom-tat')).toEqual(['1:failed:workspace_error']);
    expect(() => git(s.repo, 'config', '--local', 'core.hooksPath')).toThrow();
    expect(await s.cutShort()).toEqual([]);
  });

  it('T-15-45: app đóng tiếp trước khi kịp kết thúc session → lần mở sau vẫn xong, lượt AI chỉ tính một lần', async () => {
    const s = await hanging([agentStep(), commitStep(), tomTat]);
    s.reopen(s.made.id);
    const x = s.reopen(s.made.id);
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.states('tom-tat')).toEqual(['1:failed:interrupted']);
    expect(x.events('agent_turn')).toHaveLength(2);
  });

  it('T-15-45: app đóng đúng lúc bước chính vừa xong, bước phụ chưa kịp mở → session xong, không có lần chạy nào của bước phụ', async () => {
    const s = await hanging([agentStep(), commitStep(), tomTat]);
    s.db.exec("DELETE FROM step_runs WHERE step_id = 'tom-tat'");
    const x = s.reopen(s.made.id);
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.states('tom-tat')).toEqual([]);
    expect(await s.cutShort()).toEqual(['tom-tat']);
  });

  it.each([['không khai', {}], ['continue', { on_fail: 'continue' }]])('T-15-45: bước AI chính nằm cuối bị ngắt → bị ngắt như thường, chạy tiếp được; on_fail: %s', async (_, onFail) => {
    const { on_fail: _ignore, ...main } = tomTat;
    const s = await hanging([agentStep(), commitStep(), { ...main, ...onFail }]);
    const x = s.reopen(s.made.id);
    expect(x.session()).toEqual({ state: 'failed', reason: 'interrupted', resumable: 1 });
    expect(x.states('tom-tat')).toEqual(['1:failed:interrupted']);
    expect(await s.cutShort()).toEqual([]);
  });

  it('T-15-45: workflow chỉ có bước phụ → bị ngắt như thường, vì chưa có gì xong', async () => {
    const s = await hanging([tomTat]);
    expect(s.reopen(s.made.id).session()).toEqual({ state: 'failed', reason: 'interrupted', resumable: 1 });
  });
});
