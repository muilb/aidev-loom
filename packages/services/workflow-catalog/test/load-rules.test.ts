// T-05-10 (02 §3.8 quy tắc 2–4, 6, 7; F05 R1, plan §11.4 S5, S6): `validateWorkflow` chạy lúc nạp cho mọi nguồn, luật riêng của
// file project (`chat`, `policy:`). Mọi ca đi qua danh mục thật: file sai bị bỏ riêng, kèm lý do. Git thật ở engine-host.
import { ENGINE_QUERIES, type WorkflowSkipped, type WorkflowSource } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createLayeredCatalog, createWorkflowCatalog, loadCatalog, type WorkflowFile } from '../src/index.ts';

type Obj = Record<string, unknown>;
const PID = '01JF0000000000000000000001';
const DIR = '.aidev/workflows/';
const agent = (id: string, over: Obj = {}): Obj => ({ id, uses: 'agent', with: { role: 'reviewer', profile: 'read-only', prompt: 'x' }, ...over });
const says = (id: string, prompt: string): Obj => agent(id, { with: { role: 'reviewer', profile: 'read-only', prompt } });
const check: Obj = { id: 'test', uses: 'check', with: { checks: ['unit'] } };
const approval = (over: Obj = {}, more: Obj = {}): Obj => ({ id: 'ok', uses: 'approval', with: { title: 'Duyệt', ...over }, ...more });
const wf = (steps: Obj[], over: Obj = {}): Obj => ({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', params: { p: { type: 'string' } }, steps, ...over });
const goto = (to: string) => ({ on_fail: { goto: to, max_attempts: 2, feedback: 'none' } });

/** Nạp một file: `fieldErrors` khi bị bỏ, null khi dùng được. */
function load(data: unknown, source: WorkflowSource, extra: Partial<WorkflowFile> = {}) {
  let out: { message: string; reason: string; errors: Record<string, string> | undefined } | null = null;
  const cat = loadCatalog([{ file: 'f.yaml', data, ...extra }], (_f, message, i) => { out = { message, reason: i.cause.reason, errors: i.rejected?.fieldErrors }; }, undefined, source);
  expect(cat.size).toBe(out === null ? 1 : 0);
  return out as { message: string; reason: string; errors: Record<string, string> | undefined } | null;
}

const layered = (builtIns: WorkflowFile[], files: WorkflowFile[], warnings: string[] = []) =>
  createLayeredCatalog(createWorkflowCatalog({ source: { builtIns: () => builtIns } }), {
    project: { configSha: () => Promise.resolve('a'.repeat(40)), read: () => Promise.resolve({ files, skipped: [] }) }, onWarning: (_f, m) => void warnings.push(m),
  });
const project = (name: string, data: unknown): WorkflowFile => ({ file: `${DIR}${name}`, data });
const names = (skipped: readonly WorkflowSkipped[]) => skipped.map((s) => [s.file.slice(DIR.length), s.reason]);

describe.each<WorkflowSource>(['built-in', 'project'])('T-05-10 quy tắc 02 §3.8 lúc nạp, nguồn %s', (source) => {
  it.each<[string, Obj, Record<string, string>]>([
    ['2: step type chưa có', wf([{ id: 'r', uses: 'chua-co' }]), { 'steps.0.uses': 'unknown_step_type' }],
    ['2: uses trùng tên thuộc tính của object', wf([{ id: 'r', uses: 'constructor' }]), { 'steps.0.uses': 'unknown_step_type' }],
    ['2: with có trường lạ', wf([agent('a'), { ...check, with: { checks: ['unit'], khac: 1 } }]), { 'steps.1.with': 'invalid_with' }],
    ['2: with thiếu', wf([{ id: 'test', uses: 'check' }]), { 'steps.0.with.checks': 'invalid_with' }],
    ['2: git.pr có with', wf([check, { id: 'pr', uses: 'git.pr', with: { base: 'x' } }]), { 'steps.1.with': 'invalid_with' }],
    ['2: git.commit thiếu message', wf([{ id: 'c', uses: 'git.commit' }]), { 'steps.0.with.message': 'invalid_with' }],
    ['2: input thiếu schema', wf([{ id: 'i', uses: 'input', with: { question: 'x' } }]), { 'steps.0.with.schema': 'invalid_with' }],
    ['3: goto tiến', wf([{ ...check, ...goto('b') }, agent('b')]), { 'steps.0.on_fail.goto': 'goto_not_before' }],
    ['3: goto chính nó', wf([{ ...check, ...goto('test') }]), { 'steps.0.on_fail.goto': 'goto_not_before' }],
    ['3: on_changes trỏ bước sau', wf([approval({ on_changes: 'b' }), agent('b')]), { 'steps.0.with.on_changes': 'on_changes_not_before' }],
    ['4: tham số không khai', wf([says('a', '{{params.khong}}')]), { 'steps.0.with.prompt': 'unknown_param' }],
    ['4: bước đứng sau', wf([says('a', '{{steps.b.output.x}}'), agent('b')]), { 'steps.0.with.prompt': 'step_not_before' }],
    ['4: gốc lạ', wf([says('a', '{{env.HOME}}')]), { 'steps.0.with.prompt': 'bad_root' }],
    ['4: biểu thức', wf([says('a', '{{ a | b }}')]), { 'steps.0.with.prompt': 'template_syntax' }],
    ['4: when trỏ bước sau', wf([agent('a', { when: 'steps.b.status == passed' }), agent('b')]), { 'steps.0.when': 'step_not_before' }],
    ['4: when của approval không theo params', wf([agent('a'), approval({}, { when: 'steps.a.output.ok' })]), { 'steps.1.when': 'approval_when_not_params' }],
    ['6: khai policy tay', wf([check, { id: 'pol', uses: 'policy' }, { id: 'pr', uses: 'git.pr' }]), { 'steps.1.uses': 'policy_manual' }],
    ['6: git.pr không có check trước', wf([agent('a'), { id: 'pr', uses: 'git.pr' }, check]), { 'steps.1.uses': 'pr_without_check' }],
  ])('quy tắc %s → bỏ file, chỉ đúng chỗ', (_n, data, errors) => {
    const r = load(data, source);
    expect(r).toMatchObject({ reason: 'invalid', errors });
    expect(Object.keys(r?.errors ?? {})).toEqual(Object.keys(errors));
    expect(r?.message.startsWith(`${Object.keys(errors)[0]}: `)).toBe(true);
  });

  it('quy tắc 7: quá 30 bước, quá 20 tham số, file quá 64 KB → bỏ file', () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { type: 'string' }]));
    const steps = (n: number) => Array.from({ length: n }, (_, i) => agent(`s${i}`));
    expect(load(wf(steps(31)), source)).toMatchObject({ reason: 'invalid', message: expect.stringMatching(/^steps: \S/), errors: undefined });
    expect(load(wf(steps(1), { params: many(21) }), source)?.message).toBe('params: too_many_params');
    expect(load(wf(steps(30), { params: many(20) }), source, { bytes: 64 * 1024 })).toBeNull();
    expect(load(wf(steps(1)), source, { bytes: 64 * 1024 + 1 })).toMatchObject({ reason: 'invalid', message: 'file > 65536 byte' });
  });

  it('đủ mọi step type, goto lùi, template và when đúng gốc → dùng được; with còn template chưa render không bị báo sai', () => {
    const steps = [
      says('plan', '{{params.p}} {{session.request}} {{project.name}} {{app.locale}}'),
      approval({ title: `{{params.p}}${'x'.repeat(200)}`, on_changes: 'plan' }, { when: 'params.p' }),
      { id: 'ask', uses: 'input', when: 'not steps.plan.output.ok', with: { question: 'x', schema: { a: { type: 'string' } } } },
      { id: 'kind', uses: 'decide', with: { state: '{{steps.plan.output.x}}', question: { type: 'noul', instructions: 'x' }, on_uncertain: 'human' } },
      { id: 'commit', uses: 'git.commit', with: { message: '{{session.title}}' } },
      { ...check, with: { checks: ['unit', '{{params.p}}'] }, ...goto('plan') },
      { id: 'pr', uses: 'git.pr' },
    ];
    expect(load(wf(steps), source)).toBeNull();
    // Render luôn ra chuỗi: trường cần mảng mà viết bằng template thì không bao giờ chạy được.
    expect(load(wf([{ ...check, with: { checks: '{{params.p}}' } }]), source)?.errors).toEqual({ 'steps.0.with.checks': 'invalid_with' });
  });
});

describe('T-05-10 luật riêng của file project (plan F05 §11.4 S5, S6)', () => {
  const CHAT = wf([agent('chat')], { id: 'chat', title: 'Chat gốc' });

  it('AC-05-15 (engine): `id: chat`, `policy:` cấp workflow → skipped `invalid` kèm lý do rõ; chat vẫn là built-in, không bị đánh dấu ghi đè', async () => {
    const cat = layered([{ file: 'chat.yaml', data: CHAT }], [
      project('chat.yaml', wf([agent('x')], { id: 'chat', title: 'Chat của repo' })), project('p.yaml', wf([agent('x')], { id: 'co-policy', policy: 'chat-che' })), project('tot.yaml', wf([agent('x')])),
    ]);
    const { entries, skipped } = await cat.view(PID);
    expect(entries.map((e) => [e.source, e.workflow.id, e.workflow.title, e.overridden, e.effective])).toEqual([['built-in', 'chat', 'Chat gốc', false, true], ['project', 'flow', 'Flow', false, true]]);
    expect(skipped).toEqual([
      { file: `${DIR}chat.yaml`, reason: 'invalid', message: 'id: id "chat" dành riêng cho chat của app, hãy đặt id khác' },
      { file: `${DIR}p.yaml`, reason: 'invalid', message: 'policy: chưa hỗ trợ policy cấp workflow, hãy bỏ trường này' },
    ]);
    expect(ENGINE_QUERIES['workflow.list'].output.safeParse({ items: [], skipped }).error).toBeUndefined();
    expect((await cat.find('chat', { projectId: PID })).source).toBe('built-in');
    await expect(cat.find('chat', { projectId: PID, source: 'project' })).rejects.toMatchObject({ error: { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } } });
    await expect(cat.find('co-policy', { projectId: PID, source: 'project' })).rejects.toMatchObject({ error: { fieldErrors: { policy: 'policy_unsupported' } } });
  });

  it('hai luật này không áp cho built-in', () => {
    expect(load(CHAT, 'built-in')).toBeNull();
    expect(load(wf([agent('a')], { policy: 'chat-che' }), 'built-in')).toBeNull();
  });

  it('kiểm trước khi xét trùng id: file bị bỏ không che file đúng cùng id, không che built-in', async () => {
    const cat = layered([{ file: 'implement.yaml', data: wf([agent('a')], { id: 'implement', title: 'Gốc' }) }], [
      project('a.yaml', wf([agent('x')], { policy: 'chat-che' })), project('b.yaml', wf([{ ...check, ...goto('test') }])), project('c.yaml', wf([agent('x')], { title: 'Đúng' })),
      project('d.yaml', wf([agent('x')], { title: 'Trùng' })), project('e.yaml', wf([says('x', '{{env.A}}')], { id: 'implement', title: 'Hỏng' })),
    ]);
    const { entries, skipped } = await cat.view(PID);
    expect(entries.map((e) => [e.source, e.workflow.title, e.effective])).toEqual([['built-in', 'Gốc', true], ['project', 'Đúng', true]]);
    expect(names(skipped)).toEqual([['a.yaml', 'invalid'], ['b.yaml', 'invalid'], ['d.yaml', 'duplicate_id'], ['e.yaml', 'invalid']]);
  });

  it('cảnh báo (nhãn decide viết sai) không làm mất workflow của project', async () => {
    const warnings: string[] = [];
    const kind = { id: 'kind', uses: 'decide', with: { state: 'x', question: { type: 'noul', instructions: 'x' }, on_uncertain: 'human' } };
    const { entries, skipped } = await layered([], [project('w.yaml', wf([kind, agent('go', { when: 'steps.kind.output.label == yess' })]))], warnings).view(PID);
    expect(entries.map((e) => e.workflow.id)).toEqual(['flow']);
    expect(skipped).toEqual([]);
    expect(warnings).toEqual(['bước go: when so với nhãn "yess" không có trong bước decide kind']);
  });

  it('alias YAML mở ra quá lớn → bỏ đúng file đó, không kiểm từng chuỗi; file gần 64 KB vẫn kiểm bình thường', async () => {
    const alias = (n: number, each: string) => wf([{ id: 's', uses: 'x', with: { b: Array(95).fill(Array(n).fill(each)) } }]);
    const cat = layered([], [project('a.yaml', alias(8500, '{{}}')), project('b.yaml', alias(1, '{{e}}'.repeat(12_000))), project('c.yaml', wf([says('a', 'x'.repeat(60_000))]))]);
    const { entries, skipped } = await cat.view(PID);
    expect(entries.map((e) => e.file)).toEqual([`${DIR}c.yaml`]);
    expect(skipped.map((s) => s.message)).toEqual(Array(2).fill('nội dung quá lớn sau khi mở alias YAML'));
  });

  it('lý do không chép nội dung dài hay ký tự điều khiển của file; nhiều lỗi vẫn trong trần của contract', async () => {
    const secret = `a${'k'.repeat(3000)}`;
    const cat = layered([], [
      project('dai.yaml', wf([says('a', `{{params.${secret}}}`), says('b', `{{ x\u001b[31m\u202e${secret} }}`)])),
      project('nhieu.yaml', wf([...Array.from({ length: 29 }, (_, i) => agent(`s${i}`, { when: 'env.X' })), says('a', '{{env.X}}'.repeat(5000))], { id: 'nhieu' })),
      project('khoa.yaml', wf([{ id: 'i', uses: 'input', with: { question: 'x', schema: { [`${secret}\n`]: { type: 'string' } } } }], { id: 'khoa' })),
    ]);
    const { skipped } = await cat.view(PID);
    expect(names(skipped)).toEqual([['dai.yaml', 'invalid'], ['nhieu.yaml', 'invalid'], ['khoa.yaml', 'invalid']]);
    for (const s of skipped) {
      expect(s.message.length).toBeLessThanOrEqual(300);
      expect(s.message).not.toMatch(/[\p{Cc}\p{Cf}]|k{161}/u);
    }
    expect(skipped[0]?.message).toMatch(/^steps\.0\.with\.prompt: .+…; steps\.1\.with\.prompt: /);
    expect(ENGINE_QUERIES['workflow.list'].output.safeParse({ items: [], skipped }).error).toBeUndefined();
    for (const id of ['flow', 'nhieu', 'khoa']) {
      const err = await cat.find(id, { projectId: PID, source: 'project' }).catch((e: unknown) => (e as { error: { fieldErrors: Record<string, string> } }).error);
      const errors = Object.entries((err as { fieldErrors: Record<string, string> }).fieldErrors);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.length).toBeLessThanOrEqual(20);
      for (const [k, v] of errors) expect(k.length <= 160 && /^[a-z_]+$/.test(v) && !/[\p{Cc}\p{Cf}]/u.test(k), k).toBe(true);
    }
  });
});

describe('T-12-21: các bước cùng vai trò phải khai cùng agent (Owner chốt 2026-12-23)', () => {
  const OPUS = 'claude/opus';
  const ref = { provider: 'claude', model: 'opus' };
  const step = (id: string, role: string, spec?: unknown): Obj => agent(id, { with: { role, profile: 'read-only', prompt: 'x', ...(spec === undefined ? {} : { agent: spec }) } });
  const errorsOf = (...steps: Obj[]) => load(wf(steps), 'built-in')?.errors ?? null;
  const at = (...i: number[]) => Object.fromEntries(i.map((n) => [`steps.${n}.with.agent`, 'role_agent_conflict']));

  it.each<[string, unknown, unknown]>([
    ['hai agent khác nhau', OPUS, 'codex/default'],
    ['bước sau không khai', OPUS, undefined],
    ['bước đầu không khai', undefined, OPUS],
    ['chuỗi khác thứ tự', [OPUS, 'claude/sonnet'], ['claude/sonnet', OPUS]],
    ['chuỗi dài hơn', OPUS, [OPUS, 'claude/sonnet']],
    ['khác effort', ref, { ...ref, effort: 'high' }],
  ])('%s → lỗi ở bước sau, nêu vai trò và hai bước', (_name, a, b) => {
    const r = load(wf([step('r1', 'reviewer', a), step('r2', 'reviewer', b)]), 'built-in');
    expect(r).toEqual({ message: 'steps.1.with.agent: vai trò reviewer: bước r2 phải khai agent giống bước r1', reason: 'invalid', errors: at(1) });
  });

  it.each<[string, unknown, unknown]>([
    ['cùng không khai', undefined, undefined],
    ['cùng một agent', OPUS, OPUS],
    ['cùng chuỗi, cùng thứ tự', [OPUS, 'codex/default'], [OPUS, 'codex/default']],
    ['chuỗi một mục và viết thẳng', OPUS, [OPUS]],
    ['dạng object và dạng chữ', { model: 'opus', provider: 'claude' }, [OPUS]],
  ])('%s → hợp lệ', (_name, a, b) => {
    expect(errorsOf(step('r1', 'reviewer', a), step('r2', 'reviewer', b))).toBeNull();
  });

  it('vai trò khác nhau thì khai khác nhau được; bước loại khác đứng giữa; mọi bước so với bước đầu cùng vai trò', () => {
    expect(errorsOf(step('p', 'planner', 'codex/default'), step('r', 'reviewer', OPUS))).toBeNull();
    expect(errorsOf(step('a', 'reviewer', OPUS), check, step('p', 'planner'), step('b', 'reviewer', 'claude/sonnet'), step('c', 'reviewer', OPUS), step('d', 'reviewer'))).toEqual(at(3, 5));
  });

  it('gộp với lỗi khác của file; file project cũng bị bỏ và nêu lý do trong danh sách', async () => {
    const bad = [step('r1', 'reviewer', OPUS), step('r2', 'reviewer')];
    expect(load(wf(bad, { policy: 'chat-che' }), 'project')?.errors).toEqual({ policy: 'policy_unsupported', ...at(1) });
    const cat = layered([], [project('hai.yaml', wf(bad))]);
    expect(await cat.view(PID)).toEqual({ entries: [], skipped: [{ file: `${DIR}hai.yaml`, reason: 'invalid', message: 'steps.1.with.agent: vai trò reviewer: bước r2 phải khai agent giống bước r1' }] });
    await expect(cat.find('flow', { projectId: PID, source: 'project' })).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'workflow_invalid', fieldErrors: at(1), message: expect.stringContaining('bước r2 phải khai agent giống bước r1') },
    });
  });
});
