import { afterEach, describe, expect, it } from 'vitest';
import { createProviderRegistry } from '@aidev/kernel';
import { defaultSettings, registerSettingsHandlers } from '@aidev/service-settings';
import { claudeLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import {
  canonicalJson, loadCatalog, registerWorkflowCatalogHandlers, resolveWorkflowAgents, stepChain, workflowBudget, workflowHash, workflowRoleIssues,
  type WorkflowFile,
} from '../src/index.ts';
import type { Workflow } from '@aidev/contracts';
import { registerRolesHandlers } from '@aidev/service-agents';

// Dữ liệu giả (workflows/chat.yaml là của luồng A, T-04-10).
const CHAT = {
  schema: 'aidev/workflow@1', id: 'chat', title: 'Chat', input: { request: 'required' },
  steps: [{ id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: '{{request}}' } }],
};
const FIX = {
  schema: 'aidev/workflow@1', id: 'fix', title: 'Sửa lỗi', description: 'Sửa và review',
  params: { ticket: { type: 'string', required: true } }, budget: { tokens: 9_999_999, turns: 10 },
  steps: [
    { id: 'review', uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'review' } },
    { id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'code' } },
  ],
};

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

function setup(files: WorkflowFile[] | null = [{ file: 'chat.yaml', data: CHAT }, { file: 'fix.yaml', data: FIX }], invalid: string[] = []) {
  const registry = createProviderRegistry();
  registry.register(claudeLike());
  env = kernelEnv({ providers: registry });
  registerSettingsHandlers(env.router, { systemLocales: ['vi-VN'] });
  registerWorkflowCatalogHandlers(env.router, files ? { source: { builtIns: () => files }, onInvalid: (f) => invalid.push(f) } : {});
  return registry;
}

describe('service-workflow-catalog — nạp built-in (02 §3.9)', () => {
  it('bỏ qua file sai schema, vai trò sai profile, trùng id; giữ file hợp lệ', () => {
    const bad: string[] = [];
    const cat = loadCatalog(
      [
        { file: 'a.yaml', data: CHAT },
        { file: 'b.yaml', data: { ...CHAT, extra: 1 } },
        { file: 'c.yaml', data: CHAT },
        { file: 'd.yaml', data: { ...FIX, id: 'bad-role', steps: [{ ...FIX.steps[1], with: { role: 'reviewer', profile: 'workspace-write', prompt: 'x' } }] } },
        { file: 'e.yaml', data: { ...FIX, id: 'custom', steps: [{ ...FIX.steps[0], with: { role: 'tester', profile: 'read-only', prompt: 'x' } }] } },
        { file: 'f.yaml', data: { ...CHAT, id: 'chat2', steps: [{ ...CHAT.steps[0], with: { role: 'planner', profile: 'chat', prompt: 'x' } }] } },
      ],
      (f) => bad.push(f),
    );
    // Vai trò tuỳ chỉnh (`tester`) qua lúc nạp: đã khai báo hay chưa chỉ biết khi có cài đặt (T-12-20, `workflowRoleIssues`).
    expect([...cat.keys()]).toEqual(['chat', 'custom']);
    expect(bad).toEqual(['b.yaml', 'c.yaml', 'd.yaml', 'f.yaml']);
  });

  it('T-12-20 quy tắc 8 (02 §3.8): vai trò tuỳ chỉnh đã khai báo (app / project) qua; chưa khai báo hoặc base không hợp bước → fieldErrors', () => {
    const wf = (role: string, profile: 'read-only' | 'workspace-write' | 'chat') =>
      ({ ...FIX, steps: [FIX.steps[0], { id: 'x', uses: 'agent', with: { role, profile, prompt: 'x' } }] }) as unknown as Workflow;
    const tester = { id: 'tester', base: 'implementer' as const, label: 'Test' };
    const settings = { ...defaultSettings(['vi-VN']), agents: { ...defaultSettings(['vi-VN']).agents, customRoles: [tester] } };
    const project = { overrides: {}, restrictProviders: null, readScope: 'worktree' as const, roles: [{ id: 'docs', base: 'assistant' as const, label: 'Docs' }] };
    expect(workflowRoleIssues(wf('tester', 'workspace-write'), { settings })).toEqual({});
    expect(workflowRoleIssues(wf('docs', 'chat'), { settings, project })).toEqual({});
    expect(workflowRoleIssues(wf('docs', 'chat'), { settings })).toEqual({ 'steps.1.with.role': 'role_undeclared' });
    expect(workflowRoleIssues(wf('khong-co', 'read-only'), { settings, project })).toEqual({ 'steps.1.with.role': 'role_undeclared' });
    expect(workflowRoleIssues(wf('tester', 'chat'), { settings })).toEqual({ 'steps.1.with.role': 'role_needs_assistant' });
    expect(workflowRoleIssues(wf('docs', 'workspace-write'), { settings, project })).toEqual({ 'steps.1.with.role': 'role_needs_implementer' });
    expect(workflowRoleIssues(wf('reviewer', 'workspace-write'), { settings })).toEqual({ 'steps.1.with.role': 'role_needs_implementer' });
  });

  it('hash = SHA-256 của JSON chuẩn hoá, không phụ thuộc thứ tự khoá', () => {
    const reordered = JSON.parse(JSON.stringify({ steps: CHAT.steps, id: 'chat', title: 'Chat', schema: CHAT.schema, input: CHAT.input }));
    const a = loadCatalog([{ file: 'a', data: CHAT }]).get('chat');
    const b = loadCatalog([{ file: 'b', data: reordered }]).get('chat');
    expect(a?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a?.hash).toBe(b?.hash);
    expect(canonicalJson({ b: 1, a: [2, { d: undefined, c: 'x' }] })).toBe('{"a":[2,{"c":"x"}],"b":1}');
    expect(a && workflowHash(a.workflow)).toBe(a?.hash);
  });
});

describe('service-workflow-catalog — workflow.list / get', () => {
  it('danh sách built-in: tóm tắt, workspace suy từ bước ghi file', async () => {
    setup();
    const { items } = await env.call('workflow.list', {});
    expect(items.map((i) => [i.id, i.source, i.stepCount, i.input.request, i.workspace, i.overridden])).toEqual([
      ['chat', 'built-in', 1, 'required', 'none', false],
      ['fix', 'built-in', 2, 'optional', 'worktree', false],
    ]);
    expect(items[1]).toMatchObject({ description: 'Sửa và review', params: { ticket: { type: 'string', required: true } } });
  });

  it('workflow.get trả workflow + nguồn + hash; id lạ / project lạ → not_found', async () => {
    setup();
    const out = await env.call('workflow.get', { id: 'chat' });
    expect(out).toMatchObject({ source: 'built-in', workflow: { id: 'chat', title: 'Chat' } });
    expect(out.hash).toMatch(/^[0-9a-f]{64}$/);
    expect((await env.callError('workflow.get', { id: 'khong-co' })).code).toBe('not_found');
    expect((await env.callError('workflow.list', { projectId: '01JF0000000000000000000000' })).code).toBe('not_found');
  });

  it('T-05-08: dòng built-in có hiệu lực; source khác nguồn của dòng có hiệu lực → not_found', async () => {
    setup();
    const { items } = await env.call('workflow.list', { includeShadowed: true });
    expect(items.map((i) => [i.id, i.overridden, i.effective])).toEqual([['chat', false, true], ['fix', false, true]]);
    expect((await env.call('workflow.get', { id: 'chat', source: 'built-in' })).source).toBe('built-in');
    expect((await env.callError('workflow.get', { id: 'chat', source: 'project' })).code).toBe('not_found');
    expect((await env.callError('workflow.preview', { id: 'chat', source: 'user' })).code).toBe('not_found');
  });

  it('engine chưa nối nguồn workflow → unsupported not_configured', async () => {
    setup(null);
    expect(await env.callError('workflow.list', {})).toMatchObject({ code: 'unsupported', reason: 'not_configured' });
  });
});

describe('service-workflow-catalog — workflow.preview (F02 R6)', () => {
  it('AC-02-06: agent ở Xem trước = resolveWorkflowAgents (hàm session.create dùng để snapshot)', async () => {
    const registry = setup();
    const out = await env.call('workflow.preview', { id: 'chat' });
    const settings = await env.call('settings.get', {});
    const snap = await resolveWorkflowAgents(entry(CHAT), { registry, settings });
    expect(out.agents).toEqual(snap.map((s) => s.resolution));
    expect(out).toMatchObject({
      steps: [{ id: 'chat', uses: 'agent', skipped: false, auto: false }],
      agents: [{ role: 'assistant', selected: { provider: 'claude', model: 'claude-sonnet-x' } }],
      budget: { tokens: 300_000, turns: 40, minutes: null },
      budgetCap: { tokens: 2_000_000, turns: 200, minutes: 240 },
      isolationLevel: 'A', decisions: 'off', base: null, warnings: [], teamRestrictions: null,
    });
  });

  it('AC-05-09 (engine, một phần): bước ở Xem trước mang when và on_fail (camelCase), vắng on_fail → stop', async () => {
    const loop = {
      ...FIX, id: 'loop',
      steps: [
        { ...FIX.steps[1], id: 'code', when: 'params.ticket != ""' },
        { ...FIX.steps[0], id: 'test', on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } },
        { ...FIX.steps[0], id: 'note', on_fail: 'continue' },
      ],
    };
    setup([{ file: 'loop.yaml', data: loop }]);
    const out = await env.call('workflow.preview', { id: 'loop', params: { ticket: 'A-1' } });
    expect(out.steps.map((s) => [s.id, s.when, s.onFail])).toEqual([
      ['code', 'params.ticket != ""', 'stop'],
      ['test', null, { goto: 'code', maxAttempts: 3, feedback: 'findings' }],
      ['note', null, 'continue'],
    ]);
  });

  it('implementer resolve trước reviewer (diversity) dù khai báo sau; F02 R6b: budget workflow vượt trần giữ nguyên, budgetCap là trần', async () => {
    setup();
    const out = await env.call('workflow.preview', { id: 'fix', params: { ticket: 'A-1' } });
    expect(out.agents.map((a) => [a.role, a.selected?.model])).toEqual([
      ['reviewer', 'claude-sonnet-x'],
      ['implementer', 'claude-opus-x'],
    ]);
    expect(out.budget).toEqual({ tokens: 9_999_999, turns: 10, minutes: 240 });
    expect(out.budgetCap).toEqual({ tokens: 2_000_000, turns: 200, minutes: 240 });
  });

  it('T-12-20: vai trò tuỳ chỉnh cấp app ở Xem trước (base implementer resolve trước reviewer); vai trò chưa khai báo → validation_failed workflow_invalid', async () => {
    const custom = { ...FIX, id: 'custom', steps: [FIX.steps[0], { ...FIX.steps[1], with: { ...FIX.steps[1]?.with, role: 'tester' } }] };
    const ghost = { ...CHAT, id: 'ghost', steps: [{ ...CHAT.steps[0], with: { ...CHAT.steps[0]?.with, role: 'ghost' } }] };
    setup([{ file: 'custom.yaml', data: custom }, { file: 'ghost.yaml', data: ghost }]);
    registerRolesHandlers(env.router);
    expect(await env.callError('workflow.preview', { id: 'custom', params: { ticket: 'A-1' } })).toMatchObject({
      code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.1.with.role': 'role_undeclared' },
    });
    await env.call('role.save', { id: 'tester', base: 'implementer', label: 'Test' });
    const out = await env.call('workflow.preview', { id: 'custom', params: { ticket: 'A-1' } });
    // Chuỗi rỗng → chuỗi của base; reviewer so `diversity` với agent của `tester` (base implementer) nên bỏ model đó.
    expect(out.agents.map((a) => [a.role, a.base, a.selected?.model, a.skipped.map((s) => s.reason)])).toEqual([
      ['reviewer', 'reviewer', 'claude-sonnet-x', ['unknown_provider', 'diversity']],
      ['tester', 'implementer', 'claude-opus-x', []],
    ]);
    expect(await env.callError('workflow.preview', { id: 'ghost' })).toMatchObject({ reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.role': 'role_undeclared' } });
  });

  it('step.with.agent thay cả chuỗi; budget phút của workflow không bị cắt xuống trần', () => {
    expect(stepChain('claude/opus')).toEqual([{ provider: 'claude', model: 'opus' }]);
    expect(stepChain([{ provider: 'claude', model: 'sonnet', effort: 'low' }, 'codex/default'])).toEqual([
      { provider: 'claude', model: 'sonnet', effort: 'low' },
      { provider: 'codex', model: 'default' },
    ]);
    expect(stepChain(undefined)).toBeUndefined();
    const w = entry({ ...FIX, budget: { minutes: 999 } });
    expect(workflowBudget(w, defaultSettings(['vi-VN'])).minutes).toBe(999);
  });
});

function entry(data: { id: string } & Record<string, unknown>) {
  const e = loadCatalog([{ file: 'x', data }]).get(data.id);
  if (!e) throw new Error('workflow giả không hợp lệ');
  return e.workflow;
}
