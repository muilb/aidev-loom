// T-06-33: validate workflow phần F06 (02 §3.8 quy tắc 5, 8, 9; F06 R2b, R5, R7) — lúc nạp, Xem trước.
import { ENGINE_QUERIES, PREVIEW_NOTICE_LIMITS, WorkflowSchema, type Workflow } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { claudeLike, codexLike, kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerSettingsHandlers } from '@aidev/service-settings';
import { afterEach, describe, expect, it } from 'vitest';
import { loadCatalog, type PreviewPorts, registerWorkflowCatalogHandlers, workflowCommandIssues, workflowNeedsPlugin } from './catalog-handlers.ts';

const PID = '01JF0000000000000000000001';
const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const step = (id: string, over: Record<string, unknown> = {}) => ({ id, uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'x', ...over } });
const flow = (steps: unknown[], over: Record<string, unknown> = {}) => ({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', steps, ...over });
const parse = (steps: unknown[]): Workflow => WorkflowSchema.parse(flow(steps));
const issues = (data: unknown): Record<string, string> => {
  let out = {};
  loadCatalog([{ file: 'f.yaml', data }], (_f, _r, { rejected }) => { out = rejected?.fieldErrors ?? {}; });
  return out;
};

let env: KernelEnv | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

function setup(data: unknown, ports?: PreviewPorts) {
  const providers = createProviderRegistry();
  providers.register(claudeLike());
  providers.register(codexLike());
  env = kernelEnv({ providers });
  const e = env;
  registerSettingsHandlers(e.router, { systemLocales: ['vi-VN'] });
  const warnings: string[] = [];
  registerWorkflowCatalogHandlers(e.router, { source: { builtIns: () => [{ file: 'f.yaml', data }] }, onWarning: (f, m) => warnings.push(`${f}: ${m}`), ...(ports ? { preview: ports } : {}) });
  e.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, 1)').run(PID, 'p', 'D:/p');
  // Kết quả phải hợp schema của contracts (trần của `notices`).
  const preview = async (o: { projectId?: string } = {}) => ENGINE_QUERIES['workflow.preview'].output.parse(await e.call('workflow.preview', { id: 'flow', params: {}, ...o }));
  return { warnings, preview };
}

describe('lúc nạp (T-06-33)', () => {
  it('quy tắc 5: bước workspace-write mà khai workspace: none → lỗi ở `workspace`; vắng hoặc worktree → được', async () => {
    const code = step('code', { role: 'implementer', profile: 'workspace-write' });
    expect(issues(flow([code], { workspace: 'none' }))).toEqual({ workspace: 'write_needs_worktree' });
    expect(issues(flow([code], { workspace: 'worktree' }))).toEqual({});
    expect(issues(flow([code]))).toEqual({});
    expect(issues(flow([step('a')], { workspace: 'none' }))).toEqual({});
    await expect(setup(flow([code], { workspace: 'none' })).preview()).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { workspace: 'write_needs_worktree' } },
    });
  });

  it('AC-06-35, quy tắc 9: output_schema ngoài tập con strict → lỗi đúng khoá; schema strict → được', () => {
    expect(issues(flow([step('a', { output_schema: SCHEMA })]))).toEqual({});
    expect(issues(flow([step('a'), step('b', { output_schema: { ...SCHEMA, required: [] } })]))).toEqual({ 'steps.1.with.output_schema.properties.ok': 'required_missing' });
    expect(issues(flow([step('a', { output_schema: { type: 'object', properties: {} } })]))).toEqual({ 'steps.0.with.output_schema': 'additional_properties' });
  });
});

describe('slash command theo plugin snapshot (AC-06-02, T-06-33)', () => {
  const plugin = { name: 'repo', commands: ['hello', 'a:b'], skills: [] };
  it.each([
    ['/hello x', false], [' /a:b', false], ['/repo:hello', false], ['/etc/hosts là gì', false], ['chạy /khong-co', false], ['/{{params.cmd}} x', false], ['/hello {{params.x}}', false],
    ['/khong-co', true], ['/HELLO', true], ['/khac:hello', true], ['/repo:khong-co', true], ['\n/khong-co a', true],
  ])('%j → lỗi: %s', (prompt, bad) => {
    expect(workflowCommandIssues(parse([step('a'), step('b', { prompt })]), plugin)).toEqual(bad ? { 'steps.1.with.prompt': 'unknown_command' } : {});
  });

  it('T-05-14: lệnh ở đầu nội dung prompt_file kiểm như `prompt`, lỗi đúng trường; chưa đọc được file thì bỏ qua', () => {
    const w = parse([step('a', { prompt: undefined, prompt_file: 'p.md' }), step('b', { prompt: '/hello' })]);
    const text = (t: string) => () => t;
    expect(workflowCommandIssues(w, plugin, text('\n/khong-co x'))).toEqual({ 'steps.0.with.prompt_file': 'unknown_command' });
    for (const ok of ['/a:b', '/{{params.x}}', '/etc/hosts', 'chạy /khong-co']) expect(workflowCommandIssues(w, plugin, text(ok)), ok).toEqual({});
    expect(workflowCommandIssues(w, plugin)).toEqual({});
    const only = parse([step('a', { prompt: undefined, prompt_file: 'p.md' })]);
    expect([workflowNeedsPlugin(only), workflowNeedsPlugin(only, text('/x')), workflowNeedsPlugin(only, text('x'))]).toEqual([false, true, false]);
  });

  it('Xem trước: hỏi lệnh ở đúng base, lệnh lạ → validation_failed; chỉ hỏi khi workflow dùng .claude/ hoặc CLAUDE.md', async () => {
    const asked: unknown[] = [];
    const base = { kind: 'remote' as const, ref: 'origin/main', sha: 'a'.repeat(40), fetchedAt: 1, stale: false, configDiffersFromTeam: false };
    const ports = (b: typeof base | null): PreviewPorts => ({
      project: () => Promise.resolve({ base: b, warnings: [], teamRestrictions: null }),
      plugin: (r) => (asked.push(r), Promise.resolve({ ...plugin, changes: [] })),
    });
    const bad = flow([step('a', { prompt: '/khong-co' })], { workspace: 'worktree' });
    await expect(setup(bad, ports(base)).preview({ projectId: PID })).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.prompt': 'unknown_command' }, message: expect.stringContaining('có: hello, a:b') },
    });
    expect(asked).toEqual([{ projectId: PID, sha: base.sha }]);
    env?.close();
    // Chưa biết base (chưa fetch lần nào) hoặc chưa chọn project: chưa kết luận được.
    await setup(bad, ports(null)).preview({ projectId: PID });
    env?.close();
    await setup(bad, ports(base)).preview();
    env?.close();
    await setup(flow([step('a')]), ports(null)).preview({ projectId: PID });
    expect(asked).toHaveLength(1);
    env?.close();
    await setup(flow([step('a', { prompt: '/hello' })]), ports(null)).preview({ projectId: PID });
    expect(asked[1]).toEqual({ projectId: PID });
  });

  it('cảnh báo file bị làm sạch: ghi một lần dù Xem trước nhiều lần, gộp theo file, không chặn', async () => {
    const changes = [{ file: '.claude/commands/a.md', line: 1, kind: 'shell_disabled' }, { file: '.claude/commands/a.md', line: 2, kind: 'shell_disabled' }, { file: 'CLAUDE.md', line: 1, kind: 'shell_disabled' }];
    const t = setup(flow([step('a', { project_instructions: true })]), { plugin: () => Promise.resolve({ ...plugin, changes }) });
    await t.preview({ projectId: PID });
    await t.preview({ projectId: PID });
    expect(t.warnings).toEqual(['f.yaml: 2 file trong .claude/ bị làm sạch hoặc bỏ khi tạo snapshot: .claude/commands/a.md, CLAUDE.md']);
    expect((await t.preview({ projectId: PID })).notices).toEqual([{ code: 'plugin_files_sanitized', files: ['.claude/commands/a.md', 'CLAUDE.md'], total: 2 }]);
  });

  it('T-06-33: lưu ý file bị làm sạch theo trần của contracts: files cắt, total là số thật, đường dẫn dài bị cắt', async () => {
    const L = PREVIEW_NOTICE_LIMITS;
    const changes = Array.from({ length: L.files + 5 }, (_, i) => ({ file: `.claude/commands/${i === 0 ? 'x'.repeat(L.filePath + 50) : i}.md`, line: 1, kind: 'shell_disabled' }));
    const t = setup(flow([step('a', { project_instructions: true })]), { plugin: () => Promise.resolve({ ...plugin, changes }) });
    const [n] = (await t.preview({ projectId: PID })).notices ?? [];
    expect(n).toMatchObject({ code: 'plugin_files_sanitized', total: L.files + 5 });
    expect(n?.code === 'plugin_files_sanitized' && [n.files.length, n.files[0]?.length]).toEqual([L.files, L.filePath]);
  });

  it('T-06-33: không có gì đáng lưu ý → notices rỗng', async () => {
    expect((await setup(flow([step('a')])).preview()).notices).toEqual([]);
  });

  it('workflowNeedsPlugin: skills, project_instructions, prompt `/…`', () => {
    for (const w of [{ skills: 'all' }, { skills: ['x'] }, { project_instructions: true }, { prompt: ' /x' }]) expect(workflowNeedsPlugin(parse([step('a', w)]))).toBe(true);
    for (const w of [{}, { skills: 'off' }, { project_instructions: false }]) expect(workflowNeedsPlugin(parse([step('a', w)]))).toBe(false);
    const review = (w: object) => workflowNeedsPlugin(parse([{ id: 'soat', uses: 'review', with: w }]));
    expect([review({ project_instructions: true }), review({ project_instructions: false }), review({})]).toEqual([true, false, false]);
  });
});

describe('agent của bước (T-06-33)', () => {
  it('AC-06-34: max_turns ở bước chạy Codex → cảnh báo, vẫn Xem trước được; Claude hoặc không khai → không', async () => {
    const codex = { role: 'planner', agent: 'codex/default' };
    const t = setup(flow([step('a', { ...codex, max_turns: 5 }), step('b', codex), step('c', { role: 'assistant', agent: 'claude/opus', max_turns: 5 })]));
    // Codex không ép được phạm vi đọc: chỉ chọn được khi app cho `unrestricted`.
    await env?.call('settings.update', { security: { readScope: 'unrestricted' } } as never);
    expect((await t.preview()).agents.map((a) => a.selected?.provider)).toContain('codex');
    expect(t.warnings).toEqual(['f.yaml: bước a: Codex không áp được max_turns']);
    expect((await t.preview()).notices).toEqual([{ code: 'max_turns_unsupported', stepId: 'a', provider: 'codex' }]);
  });

  it('AC-06-11: vai trò implementer mà chuỗi của bước chỉ có Codex → lỗi ở `agent`; có Claude trong chuỗi, hoặc vai trò khác → được', async () => {
    const code = (agent: unknown, role = 'implementer') => flow([step('a', { role, agent })]);
    await expect(setup(code('codex/default')).preview()).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: { 'steps.0.with.agent': 'provider_cannot_write' } },
    });
    for (const w of [code(['codex/default', 'claude/opus']), code('codex/default', 'planner'), code('chua-co/x')]) {
      env?.close();
      await expect(setup(w).preview()).resolves.toBeDefined();
    }
  });
});

describe('lưu ý nhãn decide ở Xem trước (T-06-33, F14 R17)', () => {
  it('when so với nhãn bước decide không khai → notice kèm bước, bước decide, nhãn; nhãn đúng → không có', async () => {
    const decide = { id: 'triage', uses: 'decide', with: { state: '{{session.request}}', question: { type: 'choice', instructions: 'Loại?', options: { bug: null, docs: null } }, on_uncertain: 'human' } };
    const go = (label: string) => ({ id: 'go', uses: 'input', when: `steps.triage.output.label == ${label}`, with: { question: 'x', schema: { a: { type: 'string' } } } });
    expect((await setup(flow([decide, go('docs')])).preview()).notices).toEqual([]);
    env?.close();
    expect((await setup(flow([decide, go('dosc')])).preview()).notices).toEqual([{ code: 'unknown_decide_label', stepId: 'go', decideStepId: 'triage', label: 'dosc' }]);
  });
});
