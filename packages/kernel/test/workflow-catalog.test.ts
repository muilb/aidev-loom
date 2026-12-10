import { afterEach, describe, expect, it } from 'vitest';
import { createProviderRegistry } from '../src/provider-registry.ts';
import { defaultSettings, registerSettingsHandlers } from '../src/settings/index.ts';
import {
  canonicalJson, loadCatalog, registerWorkflowCatalogHandlers, resolveWorkflowAgents, stepChain, workflowBudget, workflowHash,
  type WorkflowFile,
} from '../src/workflow-catalog/index.ts';
import { claudeLike } from './helpers/fake-providers.ts';
import { kernelEnv, type KernelEnv } from './helpers/kernel-env.ts';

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

describe('kernel/workflow-catalog — nạp built-in (02 §3.9)', () => {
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
    expect([...cat.keys()]).toEqual(['chat']);
    expect(bad).toEqual(['b.yaml', 'c.yaml', 'd.yaml', 'e.yaml', 'f.yaml']);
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

describe('kernel/workflow-catalog — workflow.list / get', () => {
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

  it('engine chưa nối nguồn workflow → unsupported not_configured', async () => {
    setup(null);
    expect(await env.callError('workflow.list', {})).toMatchObject({ code: 'unsupported', reason: 'not_configured' });
  });
});

describe('kernel/workflow-catalog — workflow.preview (F02 R6)', () => {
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
      isolationLevel: 'A', decisions: 'off', base: null,
    });
  });

  it('implementer resolve trước reviewer (diversity) dù khai báo sau; budget workflow không vượt trần', async () => {
    setup();
    const out = await env.call('workflow.preview', { id: 'fix', params: { ticket: 'A-1' } });
    expect(out.agents.map((a) => [a.role, a.selected?.model])).toEqual([
      ['reviewer', 'claude-sonnet-x'],
      ['implementer', 'claude-opus-x'],
    ]);
    expect(out.budget).toEqual({ tokens: 2_000_000, turns: 10, minutes: 240 });
  });

  it('step.with.agent thay cả chuỗi; budget phút của workflow bị chặn ở trần', () => {
    expect(stepChain('claude/opus')).toEqual([{ provider: 'claude', model: 'opus' }]);
    expect(stepChain([{ provider: 'claude', model: 'sonnet', effort: 'low' }, 'codex/default'])).toEqual([
      { provider: 'claude', model: 'sonnet', effort: 'low' },
      { provider: 'codex', model: 'default' },
    ]);
    expect(stepChain(undefined)).toBeUndefined();
    const w = entry({ ...FIX, budget: { minutes: 999 } });
    expect(workflowBudget(w, defaultSettings(['vi-VN'])).minutes).toBe(240);
  });
});

function entry(data: { id: string } & Record<string, unknown>) {
  const e = loadCatalog([{ file: 'x', data }]).get(data.id);
  if (!e) throw new Error('workflow giả không hợp lệ');
  return e.workflow;
}
