// T-05-26 trên engine thật (F05 R7; AC-05-05, AC-05-11 phía engine): `workflow.dryRun` chạy runner của lõi, không chạm DB, provider hay thư mục của app.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, type DryRunOutput, WorkflowSchema } from '@aidev/contracts';
import { createProviderRegistry, type ReviewPort, type StepContext } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDry } from '../src/dry-run.ts';
import { echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const HEAD = 'schema: aidev/workflow@1\nid: thu\ntitle: Thử\n';
const agent = (id: string, extra = '', prompt = 'làm') => `  - id: ${id}\n    uses: agent\n${extra}    with: { role: implementer, profile: workspace-write, prompt: "${prompt}" }\n`;
const check = (id: string, extra = '') => `  - id: ${id}\n    uses: check\n${extra}    with: { checks: [unit] }\n`;
const goto = (to: string, max: number) => `    on_fail: { goto: ${to}, max_attempts: ${max}, feedback: findings }\n`;
const approval = (id: string, extra = '') => `  - id: ${id}\n    uses: approval\n    with: { title: Duyệt, show: [diff]${extra} }\n`;
const decide = (onUncertain: string, extra = '') =>
  `  - id: loai\n    uses: decide\n${extra}    with: { state: "x", question: { type: choice, instructions: "loại?", options: { docs: tài liệu, code: mã } }, on_uncertain: ${onUncertain} }\n`;

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot() {
  const home = tempHome();
  const providers = createProviderRegistry();
  const fake = createFakeProvider({ script: echoScript });
  const calls = vi.spyOn(fake, 'run');
  providers.register(fake);
  const errors: unknown[] = [];
  const engine = startEngine({ aidevHome: home, keyring: RING, providers, git: null, onError: (e) => void errors.push(e) });
  engines.push(engine);
  const send = (yaml: string, scenario: object = {}, prompts?: object[], source?: string) => engine.dispatch({ apiVersion: 1, id: 'c1', kind: 'query', name: 'workflow.dryRun', input: { yaml, scenario, prompts, ...(source === undefined ? {} : { source }) } } as never) as Promise<
    { ok: true; output: DryRunOutput } | { ok: false; error: { code: string; reason?: string; fieldErrors?: object } }>;
  /** `bước✓`, `bước✕`, `bước-` (bỏ qua) theo thứ tự, rồi trạng thái cuối. */
  const run = async (yaml: string, scenario?: object, prompts?: object[]) => {
    const r = await send(yaml, scenario, prompts);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const mark = { passed: '✓', failed: '✕', skipped: '-' };
    return { ...r.output, path: r.output.runs.map((x) => x.stepId + mark[x.result]).join(' ') };
  };
  return { home, engine, errors, calls, send, run };
}

const FULL = `${HEAD}steps:\n${agent('code')}  - id: commit\n    uses: git.commit\n    with: { message: "{{ steps.code.output.finalText }}" }\n${check('test', goto('code', 2))}${approval('approve')}  - id: pr\n    uses: git.pr\n`;

describe('engine-host: chạy thử workflow (T-05-26)', () => {
  it('AC-05-05: không kịch bản → chạy thẳng, bước policy tự chèn trước git.pr, bước duyệt không treo', async () => {
    const e = boot();
    const r = await e.run(FULL);
    expect(r.path).toBe('code✓ commit✓ test✓ approve✓ policy✓ pr✓');
    expect(r.end).toEqual({ state: 'succeeded', reason: null });
    expect(e.errors).toEqual([]);
  });

  it('AC-05-05: workflow implement có sẵn, test trượt 2 lần → quay lại code rồi đi tiếp tới pr', async () => {
    const yaml = fs.readFileSync(path.resolve(import.meta.dirname, '../../../workflows/implement.yaml'), 'utf8');
    const prompts = ['prompts/plan.md', 'prompts/implement.md', 'prompts/ghi-nho.md'].map((p) => ({ path: p, text: fs.readFileSync(path.resolve(import.meta.dirname, '../../../workflows', p), 'utf8') }));
    const r = await boot().run(yaml, { fail: { test: 2 } }, prompts);
    expect(r.path).toBe('plan✓ approve-plan- code✓ commit✓ test✕ code✓ commit✓ test✕ code✓ commit✓ test✓ approve✓ policy✓ pr✓ ghi-nho✓');
    expect(r.runs.filter((x) => x.stepId === 'test').map((x) => x.attempt)).toEqual([1, 2, 3]);
    expect(r.end.state).toBe('succeeded');
  });

  it('AC-05-05: trượt quá số lần tối đa → dừng với lý do của runner; policy trượt → policy_violation', async () => {
    const e = boot();
    const r = await e.run(FULL, { fail: { test: 3 } });
    expect(r.path).toBe('code✓ commit✓ test✕ code✓ commit✓ test✕ code✓ commit✓ test✕');
    expect(r.end).toEqual({ state: 'failed', reason: 'step_failed' });
    expect(await e.run(FULL, { fail: { policy: 1 } })).toMatchObject({ path: 'code✓ commit✓ test✓ approve✓ policy✕', end: { state: 'failed', reason: 'policy_violation' } });
  });

  it('AC-05-05: người yêu cầu sửa → quay lại `on_changes`, tối đa 3 lần như lúc chạy thật; không có `on_changes` → từ chối', async () => {
    const e = boot();
    const yaml = `${HEAD}steps:\n${agent('code')}${approval('duyet', ', on_changes: code')}`;
    expect(await e.run(yaml, { fail: { duyet: 1 } })).toMatchObject({ path: 'code✓ duyet✕ code✓ duyet✓', end: { state: 'succeeded' } });
    expect(await e.run(yaml, { fail: { duyet: 9 } })).toMatchObject({ path: Array(4).fill('code✓ duyet✕').join(' '), end: { state: 'failed', reason: 'step_failed' } });
    expect(await e.run(FULL, { fail: { approve: 1 } })).toMatchObject({ path: 'code✓ commit✓ test✓ approve✕', end: { state: 'failed', reason: 'approval_rejected' } });
  });

  it('AC-05-11: nhãn của decide chọn nhánh; "không chắc" đi theo on_uncertain', async () => {
    const e = boot();
    const yaml = (u: string, extra = '') => `${HEAD}steps:\n${agent('dau')}${decide(u, extra)}${agent('viet', '    when: steps.loai.output.label == docs\n')}${agent('sua', '    when: steps.loai.output.label == code\n')}`;
    expect((await e.run(yaml('human'))).path).toBe('dau✓ loai✓ viet✓ sua-');
    const code = await e.run(yaml('human'), { labels: { loai: 'code' } });
    expect(code.path).toBe('dau✓ loai✓ viet- sua✓');
    expect(code.runs[1]).toEqual({ stepId: 'loai', attempt: 1, result: 'passed', label: 'code' });
    // Đọc nhãn của `decide` thì kịch bản đã biết, không đánh dấu.
    expect(code.runs.some((x) => x.dependsOnResult)).toBe(false);

    const unsure = { labels: { loai: null } };
    const byDefault = await e.run(yaml('{ default: code }'), unsure);
    expect(byDefault.path).toBe('dau✓ loai✓ viet- sua✓');
    expect(byDefault.runs[1]?.label).toBeNull();
    expect((await e.run(yaml('human'), unsure)).path).toBe('dau✓ loai✓ viet- sua-');
    expect(await e.run(yaml('fail'), unsure)).toMatchObject({ path: 'dau✓ loai✕', end: { state: 'failed', reason: 'step_failed' } });
    expect((await e.run(yaml('fail', goto('dau', 1)), unsure)).path).toBe('dau✓ loai✕ dau✓ loai✕');
  });

  it('AC-05-05: `when` đọc output của bước khác decide → đánh dấu phụ thuộc kết quả thật; đọc params hay status thì không', async () => {
    const yaml = `${HEAD}params: { nhanh: { type: boolean, default: false } }\nsteps:\n${agent('code')}${agent('a', '    when: steps.code.output.structured.ok == true\n')}${agent('b', '    when: steps.code.status == passed\n')}${agent('c', '    when: not params.nhanh\n')}`;
    const e = boot();
    const r = await e.run(yaml);
    expect(r.path).toBe('code✓ a- b✓ c✓');
    expect(r.runs.map((x) => x.dependsOnResult)).toEqual([undefined, true, undefined, undefined]);
    expect((await e.run(yaml, { params: { nhanh: true } })).path).toBe('code✓ a- b✓ c-');
  });

  it('AC-05-05: template trỏ tới bước bị bỏ qua → dừng config_error như lúc chạy thật', async () => {
    const yaml = `${HEAD}params: { co: { type: boolean, default: false } }\nsteps:\n${agent('plan', '    when: params.co\n')}${agent('code', '', '{{ steps.plan.output.finalText }}')}`;
    const e = boot();
    expect(await e.run(yaml)).toMatchObject({ path: 'plan- code✕', end: { state: 'failed', reason: 'config_error' } });
    expect((await e.run(yaml, { params: { co: true } })).path).toBe('plan✓ code✓');
  });

  it('AC-05-05: vòng dài bị cắt ở 500 lượt → truncated', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `t${i}`);
    const yaml = `${HEAD}steps:\n${agent('code')}${ids.map((id) => check(id, goto('code', 20))).join('')}`;
    const r = await boot().run(yaml, { fail: Object.fromEntries(ids.map((id) => [id, 20])) });
    expect(r.runs).toHaveLength(500);
    expect(r.end).toEqual({ state: 'truncated', reason: null });
  });

  it('bước chờ mà không ai trả lời → báo lỗi, không quay mãi', async () => {
    const run = (ctx: StepContext) => Promise.resolve(ctx.human.requestInput({ question: 'gì?', schema: {} }));
    const step = { id: 'input', run, defaults: { timeoutMin: 1, resumable: false, writes: false }, parseConfig: (raw: unknown) => raw };
    const workflow = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'cho', title: 'Chờ', steps: [{ id: 'hoi', uses: 'input', with: { question: 'gì?', schema: { ten: { type: 'string' } } } }] });
    const review: ReviewPort = { newApproval: (at) => ({ approvalId: at.stepRunId, write: () => 'ok' }), outcome: () => null, pending: () => 0 };
    await expect(runDry({ workflow, request: null, params: {}, prompts: new Map(), steps: { get: () => step }, review })).rejects.toThrow('không có câu trả lời');
  });

  it('bước hội thoại (`loop: input`) và bước input không treo', async () => {
    const yaml = `${HEAD}steps:\n  - id: hoi\n    uses: input\n    with: { question: "gì?", schema: { ten: { type: string } } }\n  - id: noi\n    uses: agent\n    loop: input\n    with: { role: assistant, profile: chat, prompt: x }\n`;
    const e = boot();
    expect(await e.run(yaml)).toMatchObject({ path: 'hoi✓ noi✓', end: { state: 'succeeded' } });
    expect(await e.run(yaml, { fail: { noi: 1 } })).toMatchObject({ path: 'hoi✓ noi✕', end: { state: 'failed' } });
  });

  it('bản còn lỗi → workflow_invalid; kịch bản hay tham số không khớp → lỗi theo trường', async () => {
    const e = boot();
    expect(await e.send(FULL.replace('uses: check', 'uses: chek'))).toMatchObject({ ok: false, error: { code: 'validation_failed', reason: 'workflow_invalid' } });
    expect(await e.send('a: [')).toMatchObject({ ok: false, error: { reason: 'workflow_invalid' } });
    const yaml = `${HEAD}params: { ma: { type: string, required: true } }\nsteps:\n${agent('code')}${decide('human')}`;
    expect(await e.send(yaml)).toMatchObject({ ok: false, error: { code: 'validation_failed', fieldErrors: { 'params.ma': 'required' } } });
    expect(await e.send(yaml, { fail: { khong: 1 }, labels: { code: 'x', loai: 'la' } })).toMatchObject({
      ok: false, error: { code: 'validation_failed', fieldErrors: { 'fail.khong': 'unknown', 'labels.code': 'unknown', 'labels.loai': 'enum' } },
    });
  });

  it('T-05-37: `chat` và workflow có sẵn khai `policy` chạy thử được với source built-in; vắng source thì từ chối như bản của người dùng', async () => {
    const e = boot();
    const read = (name: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../../../workflows', name), 'utf8');
    const chat = read('chat.yaml');
    expect(await e.send(chat, {}, [], 'built-in')).toEqual({ ok: true, output: { runs: [{ stepId: 'chat', attempt: 1, result: 'passed' }], end: { state: 'succeeded', reason: null } }, apiVersion: 1, id: 'c1' });
    const policy = FULL.replace('steps:', 'policy: nghiem\nsteps:');
    expect(await e.send(policy, {}, [], 'built-in')).toMatchObject({ ok: true, output: { end: { state: 'succeeded' } } });
    for (const yaml of [chat, policy]) {
      const refused = await e.send(yaml);
      expect(refused).toMatchObject({ ok: false, error: { reason: 'workflow_invalid' } });
      expect([await e.send(yaml, {}, undefined, 'user'), await e.send(yaml, {}, undefined, 'project')]).toEqual([refused, refused]);
    }
    expect(await e.send(FULL, { fail: { test: 1 } }, undefined, 'user')).toEqual(await e.send(FULL, { fail: { test: 1 } }));
  });

  it('AC-05-05: không ghi DB của app, không gọi provider, không tạo file hay worktree', async () => {
    const e = boot();
    const { db } = e.engine.services;
    const files = () => (fs.readdirSync(e.home, { recursive: true }) as string[]).sort();
    const writes = () => db.prepare('SELECT total_changes() AS n').get<{ n: number }>()?.n;
    const seen: unknown[] = [];
    e.engine.services.bus.subscribe((evs) => seen.push(...evs));
    const before = { files: files(), writes: writes() };
    await e.run(FULL, { fail: { test: 2 } });
    await e.send(FULL, { fail: { khong: 1 } });
    expect({ files: files(), writes: writes() }).toEqual(before);
    expect(db.prepare('SELECT (SELECT COUNT(*) FROM sessions) + (SELECT COUNT(*) FROM step_runs) AS n').get()).toEqual({ n: 0 });
    expect(seen).toEqual([]);
    expect(e.calls).not.toHaveBeenCalled();
  });
});
