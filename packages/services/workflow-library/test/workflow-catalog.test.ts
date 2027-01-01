import { afterEach, describe, expect, it } from 'vitest';
import { createProviderRegistry } from '@aidev/kernel';
import { defaultSettings, registerSettingsHandlers } from '@aidev/service-settings';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import {
  canonicalJson, loadCatalog, registerWorkflowCatalogHandlers, resolveWorkflowAgents, stepChain, workflowAgentIssues, workflowBudget, workflowHash, workflowRoleIssues,
  type WorkflowFile,
} from './catalog-handlers.ts';
import { DECIDE_LIMITS, type Workflow } from '@aidev/contracts';
import { registerRolesHandlers } from '@aidev/service-agents';

// Dữ liệu giả (workflows/chat.yaml là của luồng A, T-04-10).
const CHAT = {
  schema: 'aidev/workflow@1', id: 'chat', title: 'Chat', input: { request: 'required' },
  steps: [{ id: 'chat', uses: 'agent', loop: 'input', with: { role: 'assistant', profile: 'chat', prompt: '{{session.request}}' } }],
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
    // AC-06-11: vai trò của project bị bỏ vì chuỗi có provider không ghi được file → nêu đúng lý do, kể cả khi app có vai trò cùng id.
    const withApp = { ...settings, agents: { ...settings.agents, customRoles: [{ id: 'tester', base: 'implementer' as const, label: 'T' }] } };
    expect(workflowRoleIssues(wf('tester', 'workspace-write'), { settings: withApp, project })).toEqual({});
    expect(workflowRoleIssues(wf('tester', 'workspace-write'), { settings: withApp, project: { ...project, rejected: ['tester'] } })).toEqual({ 'steps.1.with.role': 'role_capability' });
    expect(workflowRoleIssues(wf('tester', 'chat'), { settings })).toEqual({ 'steps.1.with.role': 'role_needs_assistant' });
    expect(workflowRoleIssues(wf('docs', 'workspace-write'), { settings, project })).toEqual({ 'steps.1.with.role': 'role_needs_implementer' });
    expect(workflowRoleIssues(wf('reviewer', 'workspace-write'), { settings })).toEqual({ 'steps.1.with.role': 'role_needs_implementer' });
  });

  it('AC-12-22, quy tắc 8: bước review chỉ nhận vai trò base reviewer; lỗi chỉ đúng reviewer', () => {
    const wf = (...roles: (string | undefined)[]) =>
      ({ ...FIX, steps: [{ id: 'r', uses: 'review', with: { reviewers: roles.map((role) => (role ? { role } : {})) } }] }) as unknown as Workflow;
    const role = (id: string, base: 'implementer' | 'reviewer') => ({ id, base, label: id });
    const settings = { ...defaultSettings(['vi-VN']), agents: { ...defaultSettings(['vi-VN']).agents, customRoles: [role('tester', 'implementer'), role('security-reviewer', 'reviewer')] } };
    expect(workflowRoleIssues(wf(undefined, 'reviewer', 'security-reviewer'), { settings })).toEqual({});
    expect(workflowRoleIssues(wf(undefined, 'tester', 'khong-co'), { settings })).toEqual({
      'steps.0.with.reviewers.1.role': 'role_needs_reviewer', 'steps.0.with.reviewers.2.role': 'role_undeclared',
    });
    expect(workflowRoleIssues(wf('planner'), { settings })).toEqual({ 'steps.0.with.reviewers.0.role': 'role_needs_reviewer' });
  });

  it('AC-07-16, quy tắc 9: file nhạy cảm ghi thẳng trong context.files của review → lỗi; mẫu * và template để lúc chạy', () => {
    const issues = (...context: unknown[]) => workflowAgentIssues({ steps: [{ id: 'r', uses: 'review', with: { context } }] });
    expect(issues({ text: '.env' }, { files: ['docs/a.md', '.env', 'config\\Key.PEM', '.env.example'] }, { files: ['a/.env.local/', 'docs/.ssh/config', '.env/a.md'] })).toEqual({
      'steps.0.with.context.1.files.1': 'sensitive_path', 'steps.0.with.context.1.files.2': 'sensitive_path', 'steps.0.with.context.2.files.0': 'sensitive_path',
      'steps.0.with.context.2.files.1': 'sensitive_path', 'steps.0.with.context.2.files.2': 'sensitive_path',
    });
    expect(issues({ files: ['config/**', '**/*.pem', '{{params.f}}.env'] })).toEqual({});
    for (const bad of [null, 'x', { files: '.env' }, { files: [1] }]) expect(issues(bad)).toEqual({});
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

describe('bước decide lúc nạp (F14 R17, AC-14-09)', () => {
  const question = { type: 'choice', instructions: 'Loại?', options: { bug: null, docs: null } };
  const withOf = (over: Record<string, unknown> = {}) => ({ state: '{{session.request}}', question, on_uncertain: 'human', ...over });
  const triage = (over?: Record<string, unknown>, label = 'docs', id = 'triage') => ({
    schema: 'aidev/workflow@1', id, title: 'Triage', params: { d: { type: 'string', default: 'docs' } },
    steps: [{ ...CHAT.steps[0], loop: undefined, id: 'plan' }, { id: 'triage', uses: 'decide', with: withOf(over) }, { id: 'go', uses: 'input', when: `steps.triage.output.label == ${label}`, with: { question: 'x', schema: { a: { type: 'string' } } } }],
  });
  const issues = (over: Record<string, unknown>) => {
    const out: string[] = [];
    loadCatalog([{ file: 'w.yaml', data: triage(over) }], (_f, _r, { rejected }) => out.push(...Object.keys(rejected?.fieldErrors ?? { chuaQuaSchema: '' })));
    return out;
  };

  it.each<[string, Record<string, unknown>, string[]]>([
    ['threshold 0.5', { threshold: 0.5 }, ['threshold']],
    ['threshold 1', { threshold: 1 }, ['threshold']],
    ['trường lạ', { thresold: 0.8 }, ['']],
    ['default không phải nhãn', { on_uncertain: { default: 'khac' } }, ['on_uncertain.default']],
    ['on_uncertain lạ', { on_uncertain: 'skip' }, ['on_uncertain']],
    ['nhãn sai dạng', { question: { ...question, options: { Bug: null, docs: null } } }, ['question.options.Bug']],
    ['nhiều lỗi', { threshold: 0.5, question: { ...question, instructions: '' } }, ['question.instructions', 'threshold']],
    ['state có biến nhưng template dài hơn 64 KiB (F14 R10, T-14-18)', { state: `{{session.request}}${'x'.repeat(DECIDE_LIMITS.maxStateTemplate)}` }, ['state']],
    // Render luôn ra chuỗi nên trường số / object viết bằng template không bao giờ chạy được.
    ['threshold là template', { threshold: '{{params.d}}' }, ['threshold']],
    ['question là template', { question: '{{params.d}}' }, ['question']],
    ['ngoặc không phải đường dẫn thì không được render', { on_uncertain: { default: '{{ a b }}' } }, ['on_uncertain.default']],
  ])('%s → lỗi chỉ đúng bước và trường', (_n, over, fields) => {
    expect(issues(over).sort()).toEqual(fields.map((f) => ['steps.1.with', f].filter(Boolean).join('.')).sort());
  });

  it('template chưa render không bị báo sai; phần còn lại vẫn kiểm', () => {
    expect(issues({})).toEqual([]);
    expect(issues({ on_uncertain: '{{params.d}}' })).toEqual([]);
    expect(issues({ on_uncertain: { default: '{{ params.d }}' }, threshold: 0.8 })).toEqual([]);
    expect(issues({ question: { ...question, instructions: `{{params.d}}${'x'.repeat(2000)}`, options: { bug: '{{params.d}}', docs: null } } })).toEqual([]);
    expect(issues({ on_uncertain: { default: '{{params.d}}' }, threshold: 0.5 })).toEqual(['steps.1.with.threshold']);
  });

  it('nạp: file sai bị bỏ qua kèm lý do; workflow.list không có; get / preview → workflow_invalid + fieldErrors', async () => {
    const reasons: string[] = [];
    const files = [{ file: 'bad.yaml', data: triage({ threshold: 0.5 }) }, { file: 'ok.yaml', data: triage({ threshold: 0.6 }, 'other', 'ok') }];
    expect([...loadCatalog(files, (f, r) => reasons.push(`${f} ${r}`)).keys()]).toEqual(['ok']);
    expect(reasons).toEqual([expect.stringMatching(/^bad\.yaml steps\.1\.with\.threshold: \S/)]);
    setup(files);
    expect((await env.call('workflow.list', {})).items.map((i) => i.id)).toEqual(['ok']);
    for (const name of ['workflow.get', 'workflow.preview'] as const) {
      expect(await env.callError(name, { id: 'triage' }), name).toMatchObject({ code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.1.with.threshold': expect.any(String) } });
    }
    expect((await env.callError('workflow.preview', { id: 'khong-co' })).code).toBe('not_found');
  });

  it('một file sai không che file đúng cùng id', async () => {
    setup([{ file: 'bad.yaml', data: triage({ threshold: 0.5 }) }, { file: 'ok.yaml', data: triage() }]);
    expect((await env.call('workflow.get', { id: 'triage' })).workflow.id).toBe('triage');
  });

  it('nhãn viết sai trong when → cảnh báo, workflow vẫn dùng được; nhãn đúng / other → không cảnh báo', () => {
    const load = (label: string) => {
      const warnings: string[] = [];
      const cat = loadCatalog([{ file: 'w.yaml', data: triage({}, label) }], (_f, r) => warnings.push(`lỗi ${r}`), (f, m) => warnings.push(`${f} ${m}`));
      return { size: cat.size, warnings };
    };
    expect(load('dosc')).toEqual({ size: 1, warnings: ['w.yaml bước go: when so với nhãn "dosc" không có trong bước decide triage'] });
    for (const ok of ['docs', 'other']) expect(load(ok)).toEqual({ size: 1, warnings: [] });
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

  it('AC-10-63 (Xem trước): bắt đầu từ PR → ghi mục đã bỏ qua kèm lý do; bản thường của cùng workflow vẫn chọn provider đó', async () => {
    const chain = [{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }];
    const soat = { schema: 'aidev/workflow@1', id: 'soat', title: 'Soát', steps: [{ id: 'soat', uses: 'review', with: { reviewers: [{ agent: chain }] } }] };
    setup([{ file: 'soat.yaml', data: soat }]).register(codexLike());
    const settings = await env.call('settings.get', {});
    await env.call('settings.update', { security: { ...settings.security, readScope: 'unrestricted' } } as never);
    const agent = async (more: object) => (await env.call('workflow.preview', { id: 'soat', ...more })).agents[0];
    expect(await agent({ fromPr: true })).toMatchObject({ reviewer: 'soat#1', selected: { provider: 'claude' }, skipped: [{ ref: { provider: 'codex' }, reason: 'pr_source' }] });
    expect(await agent({})).toMatchObject({ selected: { provider: 'codex' }, skipped: [] });
  });

  it('AC-07-10, AC-07-11 (Xem trước): mỗi reviewer một mục, khoá <bước>#<thứ tự>, khác implementer và khác reviewer trước; bước đứng trước vẫn chọn sau implementer', async () => {
    const chain = [{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }];
    const review = (w: object) => ({ ...FIX, id: 'soat', steps: [{ id: 'soat', uses: 'review', with: { reviewers: [{ agent: chain }, { agent: chain }], ...w } }, FIX.steps[1]] });
    const registry = setup();
    const settings = await env.call('settings.get', {});
    const brief = async (w: object) => (await resolveWorkflowAgents(w as unknown as Workflow, { registry, settings }))
      .map(({ step, resolution: a }) => [step, a.reviewer, a.selected?.model, a.skipped.map((s) => [s.ref.model, s.reason])]);
    expect(await brief(review({}))).toEqual([
      ['code', undefined, 'claude-opus-x', []],
      ['soat', 'soat#1', 'claude-sonnet-x', [['default', 'unknown_provider'], ['opus', 'diversity']]],
      ['soat', 'soat#2', undefined, [['default', 'unknown_provider'], ['opus', 'diversity'], ['sonnet', 'diversity']]],
    ]);
    // `diversity: none` ghi trong bước chỉ bỏ so với implementer, không bỏ so giữa các reviewer.
    expect((await brief(review({ diversity: 'none' }))).map((x) => x[2])).toEqual(['claude-opus-x', 'claude-opus-x', 'claude-sonnet-x']);
  });

  it('T-16-66: chọn agent cho bước đầu còn đang đọc model thì provider của bước sau đã được hỏi', async () => {
    const asked: string[] = [];
    const registry = createProviderRegistry();
    registry.register(claudeLike());
    registry.register(codexLike());
    const settings = defaultSettings(['vi-VN']);
    const watched = { ...registry, modelList: (id: string) => (asked.push(id), undefined), models: () => new Promise<never>(() => {}), check: () => new Promise<never>(() => {}) };
    const step = (id: string, role: string, provider: string) => ({ id, uses: 'agent', with: { role, prompt: 'x', profile: 'read-only', agent: { provider, model: 'default' } } });
    void resolveWorkflowAgents(entry({ schema: 'aidev/workflow@1', id: 'hai', title: 'Hai', workspace: 'none', steps: [step('a', 'planner', 'claude'), step('b', 'reviewer', 'codex')] }), { registry: watched, settings });
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual(['claude', 'codex']);
    // Reviewer của bước `review` cũng vậy.
    asked.length = 0;
    const review = { id: 'c', uses: 'review', with: { reviewers: [{ agent: { provider: 'codex', model: 'default' } }] } };
    void resolveWorkflowAgents(entry({ schema: 'aidev/workflow@1', id: 'soat', title: 'Soát', steps: [step('a', 'planner', 'claude'), review] }), { registry: watched, settings });
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual(['claude', 'codex']);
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
