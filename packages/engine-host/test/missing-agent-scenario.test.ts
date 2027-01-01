// T-06-70 (02 §7.2): workflow tự viết thiếu agent cho một vai trò, trên engine thật + git thật, provider giả. Chỉ chặn khi bước chắc chắn có thể phải chạy.
import type { ApiError, StepView, WorkflowPreview } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { sessionPort, workflowPort } from '../src/board.ts';
import { type Agent, agentStep, checkStep, checksYaml, commitStep, type Reply, scenario, type Turn } from './check-scenario.ts';

const write: Agent = (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined);
/** Bước phụ của vai trò `assistant`; `more` ghi đè phần ngoài `with`. */
const phu = (more: object = {}, id = 'phu') => ({ id, uses: 'agent', with: { role: 'assistant', profile: 'none', memory: 'off', prompt: 'viết thêm' }, ...more });
const sau = (more: object) => ({ id: 'sau', uses: 'agent', with: { role: 'planner', profile: 'none', memory: 'off', prompt: 'bước phụ: {{steps.phu.status}}' }, ...more });
const review = (more: object = {}) => ({ id: 'soat', uses: 'review', with: {}, ...more });
const IGNORE = { on_fail: 'ignore' };
const X = { x: { type: 'boolean', default: true } };
const NONE = { chain: [{ provider: 'fake', model: 'khong-co' }] };

/** `missing`: các vai trò không còn agent nào dùng được. `steps` null: dùng workflow có sẵn của app. */
async function start(steps: readonly object[] | null, missing: readonly string[] = ['assistant'], say?: (t: Turn) => Reply | undefined, params: object = X) {
  const s = await scenario({
    files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }), ...(steps ? { workflows: { rieng: steps }, params } : {}), agent: write, remote: true, ...(say ? { say } : {}),
  });
  await s.call('command', 'settings.update', { agents: { roles: Object.fromEntries(missing.map((r) => [r, NONE])) } });
  const refused = async (extra: object = {}): Promise<ApiError | undefined> => (await s.send('command', 'session.create', s.input('rieng', extra))).error;
  const preview = (params: object = {}, id = 'rieng') => s.call<WorkflowPreview>('query', 'workflow.preview', { id, projectId: s.projectId, params });
  const steps_ = async (sessionId: string) => (await s.call<{ items: StepView[] }>('query', 'session.steps', { sessionId })).items;
  return { ...s, refused, preview, steps: steps_ };
}
const unresolved = (p: WorkflowPreview) => p.agents.filter((a) => a.selected === null).map((a) => `${a.reviewer ?? a.role}:${a.optional === true ? 'bỏ qua được' : 'chặn'}`);
const notices = (p: WorkflowPreview) => p.notices?.filter((n) => n.code === 'step_without_agent');

describe('thiếu agent lúc tạo session', { timeout: 120_000 }, () => {
  it('T-06-70: công tắc của bước đang tắt → tạo được, bước bỏ qua vì điều kiện; bật lên thì chặn. Xem trước nói giống vậy', async () => {
    const s = await start([agentStep(), phu({ when: 'params.x' }), commitStep()]);
    const off = { params: { x: false } };
    const x = await s.create('rieng', off);
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect([x.states('phu'), x.states('commit')]).toEqual([['1:skipped'], ['1:passed']]);
    expect((await s.steps(x.id)).filter((v) => v.noAgent !== undefined)).toEqual([]);
    const seen = await s.preview(off.params);
    expect([unresolved(seen), notices(seen)]).toEqual([['assistant:bỏ qua được'], []]);
    expect(await s.refused()).toMatchObject({ code: 'validation_failed', reason: 'agent_unavailable', agentErrors: { assistant: [{ ref: { model: 'khong-co' } }] } });
    expect(unresolved(await s.preview())).toEqual(['assistant:chặn']);
  });

  it('T-06-70: on_fail: ignore → tạo được; tới bước thì bỏ qua với lý do, không gọi AI; bước sau chạy như sau một bước skipped', async () => {
    const s = await start([
      agentStep(), phu(IGNORE), commitStep(), checkStep(['unit']), sau({ when: 'steps.phu.status == skipped' }), sau({ id: 'khong', when: 'steps.phu.status == passed' }),
      { ...sau({ id: 'tom-tat' }), with: { role: 'planner', profile: 'none', memory: 'off', summary: 'session', prompt: 'tóm tắt' } },
    ]);
    const seen = await s.preview();
    expect([unresolved(seen), notices(seen)]).toEqual([['assistant:bỏ qua được'], [{ code: 'step_without_agent', stepId: 'phu', role: 'assistant' }]]);
    const x = await s.create('rieng');
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(['phu', 'commit', 'test', 'sau', 'khong', 'tom-tat'].map((id) => x.states(id).join())).toEqual(['1:skipped:no_agent', '1:passed', '1:passed', '1:passed', '1:skipped', '1:passed']);
    expect(s.turns.map((t) => t.step)).toEqual(['code', 'sau', 'tom-tat']);
    expect(s.turns[1]?.prompt).toContain('bước phụ: skipped');
    // Máy thiếu agent cho bước phụ là bình thường: không thành lỗi của engine, ở Xem trước cũng như lúc chạy.
    expect(s.errors.filter((e) => e.includes('chưa có agent'))).toEqual([]);
    // Nhật ký, tóm tắt session và dải bước đều nói vì sao.
    expect(x.events('step_finished').filter((e) => e['stepId'] === 'phu')).toMatchObject([{ state: 'skipped', reason: 'no_agent' }]);
    expect(s.turns[2]?.prompt).toContain('phu (agent): skipped, no_agent, chạy 1 lần');
    expect((await s.steps(x.id)).flatMap((v) => (v.noAgent === undefined ? [] : [[v.stepId, v.state, v.noAgent]]))).toEqual([['phu', 'skipped', 'assistant']]);
  });

  it.each<[string, readonly object[], string]>([
    ['bước chính', [agentStep(), commitStep()], 'implementer'],
    ['vai trò dùng cả ở bước chính lẫn bước ignore', [phu({}, 'chinh'), phu(IGNORE)], 'assistant'],
    ['điều kiện đọc bước trước: chưa biết chắc', [agentStep(), phu({ when: 'steps.code.status == failed' }), commitStep()], 'assistant'],
    ['on_fail: continue', [agentStep(), phu({ on_fail: 'continue' }), commitStep()], 'assistant'],
    ['reviewer của bước review', [agentStep(), commitStep(), review()], 'reviewer'],
  ])('T-06-70: %s thiếu agent → vẫn chặn, không có session nào', async (_n, steps, role) => {
    const s = await start(steps, [role]);
    const key = role === 'reviewer' ? 'soat#1' : role;
    expect(Object.keys((await s.refused())?.agentErrors ?? {})).toEqual([key]);
    const seen = await s.preview();
    // Đang bị chặn thì không nói là "sẽ bị bỏ qua".
    expect([unresolved(seen), notices(seen)]).toEqual([[`${key}:chặn`], []]);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('T-06-70: bước review tắt bằng tham số → thiếu reviewer vẫn tạo được', async () => {
    const s = await start([agentStep(), commitStep(), review({ when: 'params.x' })], ['reviewer']);
    expect(unresolved(await s.preview({ x: false }))).toEqual(['soat#1:bỏ qua được']);
    const x = await s.create('rieng', { params: { x: false } });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.states('soat')).toEqual(['1:skipped']);
  });

  it('T-06-70, F17 R7: bước lập plan chỉ chạy khi bật duyệt plan, máy thiếu agent cho bước đó → thẻ cỡ M không nhận được, thẻ cỡ S nhận và chạy', async () => {
    const s = await start([phu({ when: 'params.approvePlan' }, 'plan'), agentStep(), commitStep()], ['assistant'], undefined, { approvePlan: { type: 'boolean', default: false } });
    const sessions = sessionPort(s.engine.dispatch, () => 1, { ids: () => [], stopStarting: () => undefined });
    const card = async (size: 'S' | 'M') => {
      const seen = await workflowPort(s.engine.dispatch)(s.projectId, 'rieng', null, size);
      if (seen === 'fork_lost') throw new Error(seen);
      const made = sessions.create({ projectId: s.projectId, workflowId: 'rieng', request: 'Việc', params: seen.params }, null, null);
      return { ...seen, made: await made.then((id) => id, (e: unknown) => (e as { error: ApiError }).error.reason) };
    };
    expect(await card('M')).toMatchObject({ params: { approvePlan: true }, agentReady: false, made: 'agent_unavailable' });
    const small = await card('S');
    expect(small).toMatchObject({ params: {}, agentReady: true });
    const x = s.view(String(small.made));
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(x.states('plan')).toEqual(['1:skipped']);
  });

  it('T-06-70: session đã tạo giữ kết quả lúc tạo: mất agent sau đó thì vẫn chạy với agent đã chọn, có agent sau đó thì vẫn bỏ qua', async () => {
    const s = await start([agentStep(), phu(IGNORE), { id: 'hoi', uses: 'approval', with: { title: 'Xem', show: [] } }, phu(IGNORE, 'phu-2')], []);
    const snapshot = (id: string) => s.db.prepare('SELECT w.hash AS h, w.agents_json AS a FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot WHERE s.id = ?').get<{ h: string; a: string }>(id);
    const roles = (chain: object) => s.call('command', 'settings.update', { agents: { roles: { assistant: chain } } });
    const approve = (x: Awaited<ReturnType<typeof s.create>>) => s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'approve' });
    const co = await s.create('rieng');
    expect(await co.settled(), s.errors.join('; ')).toBe('waiting');
    await roles(NONE);
    const thieu = await s.create('rieng');
    expect(await thieu.settled(), s.errors.join('; ')).toBe('waiting');
    await roles({ chain: [{ provider: 'fake', model: 'fake-large' }] });
    const before = [snapshot(co.id), snapshot(thieu.id)];
    expect(before.map((b) => 'assistant' in (JSON.parse(b?.a ?? '{}') as object))).toEqual([true, false]);
    for (const x of [co, thieu]) {
      await approve(x);
      expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    }
    expect([co.states('phu'), co.states('phu-2')]).toEqual([['1:passed'], ['1:passed']]);
    expect([thieu.states('phu'), thieu.states('phu-2')]).toEqual([['1:skipped:no_agent'], ['1:skipped:no_agent']]);
    expect([snapshot(co.id), snapshot(thieu.id)]).toEqual(before);
  });

  it.each([[true], [false]])('T-06-70: workflow implement có sẵn, ghiNho = %s, thiếu agent cho vai trò trợ lý → vẫn tạo được PR', async (ghiNho) => {
    const s = await start(null);
    expect(unresolved(await s.preview({ ghiNho }, 'implement'))).toEqual(['assistant:bỏ qua được']);
    const x = await s.create('implement', { params: { ghiNho } });
    expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
    await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'approve' });
    await expect.poll(() => x.session()?.state, { timeout: 60_000 }).toBe('succeeded');
    expect(s.prCreates).toHaveLength(1);
    expect(x.states('ghi-nho')).toEqual([ghiNho ? '1:skipped:no_agent' : '1:skipped']);
  });
});
