// `workflow.preview` Phase 2 (T-02-07): `skipped` theo `when` + tham số đang nhập, bước `policy` lõi chèn, Jev qua cổng
// tuỳ chọn, `budgetCap` theo trần app, phần project qua `PreviewPorts`. Gọi qua router (kernelEnv); git thật ở engine-host.
import { afterEach, describe, expect, it } from 'vitest';
import { createProviderRegistry, withPolicySteps } from '@aidev/kernel';
import { claudeLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import type { ProjectDecisionsSettings } from '@aidev/contracts';
import { loadCatalog, type PreviewPorts, type PreviewProjectInfo, previewParams, registerWorkflowCatalogHandlers } from './catalog-handlers.ts';

const PID = '01JF0000000000000000000001';
const agent = (id: string, extra: Record<string, unknown> = {}) => ({ id, uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: id }, ...extra });

const WHEN = {
  schema: 'aidev/workflow@1', id: 'when', title: 'When',
  params: {
    docs: { type: 'boolean', default: false },
    mode: { type: 'enum', values: ['fast', 'slow'], default: 'slow' },
    n: { type: 'integer' },
  },
  steps: [
    agent('a'),
    agent('docs', { when: 'params.docs' }),
    agent('no-docs', { when: 'not params.docs' }),
    agent('fast', { when: 'params.mode == fast' }),
    agent('three', { when: 'params.n == 3' }),
    // Theo trạng thái bước trước: chỉ biết lúc chạy → không gạch ở Xem trước.
    agent('after', { when: 'steps.a.status == failed' }),
  ],
};

const PR = {
  schema: 'aidev/workflow@1', id: 'pr', title: 'PR', workspace: 'worktree',
  params: { pr: { type: 'boolean', default: true } },
  steps: [
    { id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'x' } },
    { id: 'check', uses: 'check', with: { checks: ['unit'] } },
    { id: 'open', uses: 'git.pr', when: 'params.pr', with: {} },
  ],
};

const CHAT = {
  schema: 'aidev/workflow@1', id: 'chat', title: 'Chat', input: { request: 'required' },
  steps: [{ id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: '{{session.request}}' } }],
};

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

function setup(preview?: PreviewPorts, provider = claudeLike()) {
  const registry = createProviderRegistry();
  registry.register(provider);
  env = kernelEnv({ providers: registry });
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  const files = [WHEN, PR, CHAT].map((data) => ({ file: `${data.id}.yaml`, data }));
  registerWorkflowCatalogHandlers(env.router, { source: { builtIns: () => files }, ...(preview ? { preview } : {}) });
  env.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(PID, 'p', 'D:/p');
}

describe('workflow.preview Phase 2 — when + tham số (F02 R6, T-02-07)', () => {
  it('F02 R6: bước when sai với tham số đang nhập bị gạch (ép kiểu + mặc định như session.create); when theo bước trước không gạch', async () => {
    setup();
    const skipped = async (params: Record<string, unknown>) =>
      (await env.call('workflow.preview', { id: 'when', params: params as never })).steps.filter((s) => s.skipped).map((s) => s.id);
    // Mặc định: docs=false, mode=slow, n vắng.
    expect(await skipped({})).toEqual(['docs', 'fast', 'three']);
    // Chuỗi "true" ép thành boolean, "3" thành số (cùng `validateSessionInput`).
    expect(await skipped({ docs: 'true', mode: 'fast', n: '3' })).toEqual(['no-docs']);
    // Ô đang gõ dở sai kiểu → coi như vắng, các ô khác vẫn giữ giá trị.
    expect(await skipped({ docs: true, mode: 'nhanh', n: 'x' })).toEqual(['no-docs', 'fast', 'three']);
  });

  it('previewParams: tham số sai / không khai báo bị bỏ, mặc định được điền', () => {
    const w = loadCatalog([{ file: 'w', data: WHEN }]).get('when')?.workflow;
    if (!w) throw new Error('workflow giả');
    expect(previewParams(w, { n: '7', khac: 'x', mode: 'fast' })).toEqual({ docs: false, mode: 'fast', n: 7 });
  });

  it('INV-08 (02 §3.8 quy tắc 6): Xem trước hiện bước policy lõi chèn trước git.pr (auto), cùng hàm chèn với snapshot, mang when của PR', async () => {
    setup();
    const off = await env.call('workflow.preview', { id: 'pr', params: { pr: false } });
    expect(off.steps.map((s) => [s.id, s.uses, s.auto, s.skipped, s.when])).toEqual([
      ['code', 'agent', false, false, null],
      ['check', 'check', false, false, null],
      ['policy', 'policy', true, true, 'params.pr'],
      ['open', 'git.pr', false, true, 'params.pr'],
    ]);
    const w = loadCatalog([{ file: 'w', data: PR }]).get('pr')?.workflow;
    if (!w) throw new Error('workflow giả');
    expect(off.steps.map((s) => s.id)).toEqual(withPolicySteps(w).steps.map((s) => s.id));
    const on = await env.call('workflow.preview', { id: 'pr', params: {} });
    expect(on.steps.filter((s) => s.skipped)).toEqual([]);
  });
});

describe('workflow.preview Phase 2 — budgetCap, Jev, PreviewPorts (T-02-07)', () => {
  it('AC-02-14 (engine): budgetCap = trần app trong Settings, đổi Settings có hiệu lực ngay; workflow không khai budget → theo trần', async () => {
    setup();
    const before = await env.call('workflow.preview', { id: 'when', params: {} });
    expect(before.budgetCap).toEqual({ tokens: 2_000_000, turns: 200, minutes: 240 });
    await env.call('settings.update', { budget: { session: { tokens: 3_000_000, turns: 100, minutes: 120 } } } as never);
    const after = await env.call('workflow.preview', { id: 'when', params: {} });
    expect(after.budgetCap).toEqual({ tokens: 3_000_000, turns: 100, minutes: 120 });
    expect(after.budget).toEqual({ tokens: 3_000_000, turns: 100, minutes: 120 });
  });

  it('Jev: không cổng / không project → off; cài đặt project on + shadow → shadow; ràng buộc nhóm decisions: deny thắng → off', async () => {
    let jev: ProjectDecisionsSettings = { mode: 'on', shadow: false };
    let team: PreviewProjectInfo['teamRestrictions'] = {};
    const asked: string[] = [];
    setup({
      project: async () => ({ base: null, warnings: [], teamRestrictions: team }),
      decisions: (id) => (asked.push(id), jev),
    });
    expect((await env.call('workflow.preview', { id: 'when', params: {} })).decisions).toBe('off');
    expect(asked).toEqual([]);
    expect((await env.call('workflow.preview', { id: 'when', projectId: PID, params: {} })).decisions).toBe('on');
    jev = { mode: 'on', shadow: true };
    expect((await env.call('workflow.preview', { id: 'when', projectId: PID, params: {} })).decisions).toBe('shadow');
    team = { decisions: 'deny' };
    const denied = await env.call('workflow.preview', { id: 'when', projectId: PID, params: {} });
    expect(denied).toMatchObject({ decisions: 'off', teamRestrictions: { decisions: 'deny' } });
    jev = { mode: 'off', shadow: true };
    team = {};
    expect((await env.call('workflow.preview', { id: 'when', projectId: PID, params: {} })).decisions).toBe('off');
    expect(asked).toEqual([PID, PID, PID, PID]);
  });

  it('chưa nối Jev (engine-host trước T-14-11) → decisions off dù có project', async () => {
    setup({ project: async () => ({ base: null, warnings: [], teamRestrictions: null }) });
    expect((await env.call('workflow.preview', { id: 'when', projectId: PID, params: {} })).decisions).toBe('off');
  });

  it('AC-02-12 (port): base / cảnh báo chỉ với workflow có worktree; base người chọn chỉ chuyển khi có workspace; ràng buộc nhóm luôn có khi có project', async () => {
    const calls: unknown[] = [];
    const info: PreviewProjectInfo = {
      base: { kind: 'local', ref: 'main', sha: 'a'.repeat(40), fetchedAt: null, stale: false, configDiffersFromTeam: true },
      warnings: ['aidev_uncommitted', 'aidev_uncommitted'],
      teamRestrictions: { providers: ['claude'] },
    };
    setup({ project: async (req) => (calls.push(req), info) });
    const base = { kind: 'local', branch: 'main' } as const;
    const pr = await env.call('workflow.preview', { id: 'pr', projectId: PID, params: {}, base });
    expect(pr).toMatchObject({ base: info.base, warnings: ['aidev_uncommitted'], teamRestrictions: { providers: ['claude'] } });
    const chat = await env.call('workflow.preview', { id: 'chat', projectId: PID, params: {}, base });
    expect(chat).toMatchObject({ base: null, warnings: [], teamRestrictions: { providers: ['claude'] } });
    expect(calls).toEqual([{ projectId: PID, workspace: true, base }, { projectId: PID, workspace: false }]);
    // Không project → không gọi cổng.
    expect(await env.call('workflow.preview', { id: 'pr', params: {} })).toMatchObject({ base: null, warnings: [], teamRestrictions: null });
    expect(calls).toHaveLength(2);
  });
});

describe('workflow.preview `partial`: danh sách model đọc lâu (T-12-74)', () => {
  /** Provider chỉ trả danh sách model khi được mở. */
  function slow() {
    const base = claudeLike();
    let open = (): void => undefined;
    const gate = new Promise<void>((done) => (open = done));
    return { provider: { ...base, listModels: async () => (await gate, base.listModels()) }, open: () => open() };
  }

  it('còn chờ hãng → trả ngay các bước, budget, base, ràng buộc nhóm, chưa có agent; hỏi đủ thì chờ rồi có agent', async () => {
    const { provider, open } = slow();
    const info: PreviewProjectInfo = { base: null, warnings: [], teamRestrictions: { decisions: 'deny' } };
    setup({ project: async () => info }, provider);
    const input = { id: 'pr', projectId: PID, params: {} };
    const early = await env.call('workflow.preview', { ...input, partial: true });
    expect(early).toMatchObject({ agents: [], agentsPending: true, teamRestrictions: { decisions: 'deny' }, isolationLevel: 'A' });
    let answered = false;
    const full = env.call('workflow.preview', input).finally(() => (answered = true));
    await new Promise((done) => setTimeout(done, 400));
    expect(answered).toBe(false);
    open();
    const { agents, agentsPending, ...rest } = await full;
    expect(agentsPending).toBeUndefined();
    expect(agents.map((a) => a.role)).toEqual(['implementer']);
    const { agents: _a, agentsPending: _p, ...shown } = early;
    expect(shown).toEqual(rest);
  });

  it('danh sách model có sẵn → bản `partial` đã đủ, giống hệt bản thường', async () => {
    setup();
    const full = await env.call('workflow.preview', { id: 'when', params: {} });
    expect(full.agents.length).toBeGreaterThan(0);
    expect(await env.call('workflow.preview', { id: 'when', params: {}, partial: true })).toEqual(full);
  });
});
