// T-06-35: workflow built-in `implement` (02 §3.1) và hai prompt mẫu — file thật ở `workflows/` của repo.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AgentStepWithSchema, ApprovalWithSchema, CheckWithSchema, GitCommitWithSchema, GitPrWithSchema, PolicyWithSchema,
  validateWorkflow, type AuditKeyring, type Workflow, type WorkflowSource,
} from '@aidev/contracts';
import { PROMPT_FILE_MAX_BYTES, createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { loadCatalog, WORKFLOW_STEP_TYPES, workflowBudget } from '@aidev/service-workflow-catalog';
import { defaultSettings } from '@aidev/service-settings';
import { BUILTIN_STEP_TYPES } from '@aidev/steps';
import { afterEach, describe, expect, it } from 'vitest';
import { builtInPromptFile, builtInWorkflowsDir, echoScript, type Engine, startEngine, yamlWorkflowSource } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const DIR = builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) as string;
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
/** `configSchema` của các step type mà `implement` dùng (contracts của feature chủ). */
const CONFIG: Record<string, ReturnType<Parameters<typeof validateWorkflow>[1]['stepConfig']>> = {
  agent: AgentStepWithSchema,
  approval: ApprovalWithSchema,
  'git.commit': GitCommitWithSchema,
  check: CheckWithSchema,
  'git.pr': GitPrWithSchema,
  policy: PolicyWithSchema,
};
const opts = { stepConfig: (uses: string) => CONFIG[uses] };

function implementRaw(): Record<string, unknown> {
  const errors: unknown[] = [];
  const file = yamlWorkflowSource(DIR, (e) => errors.push(e)).builtIns().find((f) => f.file === 'implement.yaml');
  expect(errors).toEqual([]);
  expect(file).toBeDefined();
  return file?.data as Record<string, unknown>;
}

describe('workflow built-in của repo lúc nạp (T-05-10, 02 §3.8)', () => {
  it('mọi file trong workflows/ hợp lệ, không cảnh báo, không khai policy; danh sách khớp với thư mục', () => {
    const said: string[] = [];
    const files = yamlWorkflowSource(DIR, (e) => said.push(String(e))).builtIns();
    const cat = loadCatalog(files, (f, r) => said.push(`${f}: ${r}`), (f, m) => said.push(`${f}: ${m}`));
    expect(said).toEqual([]);
    expect([...cat.keys()]).toEqual(['chat', 'implement', 'implement-review', 'review-pr']);
    expect(files.map((f) => f.file).sort()).toEqual(fs.readdirSync(DIR).filter((n) => /\.ya?ml$/i.test(n)).sort());
    expect(files.map((f) => f.bytes)).toEqual(files.map((f) => fs.statSync(path.join(DIR, f.file)).size));
    expect([...cat.values()].filter((e) => e.workflow.policy !== undefined)).toEqual([]);
  });

  it('file built-in quá 64 KB (quy tắc 7) → bị bỏ kèm lý do', () => {
    const dir = tempHome('aidev wf ');
    fs.writeFileSync(path.join(dir, 'to.yaml'), `${fs.readFileSync(path.join(DIR, 'chat.yaml'), 'utf8')}# ${'x'.repeat(64 * 1024)}\n`);
    const said: string[] = [];
    expect(loadCatalog(yamlWorkflowSource(dir, (e) => said.push(String(e))).builtIns(), (f, r) => said.push(`${f}: ${r}`)).size).toBe(0);
    expect(said).toEqual(['to.yaml: file > 65536 byte']);
  });

  it('danh mục nhận đúng các step type engine đăng ký (quy tắc 2)', () => {
    expect([...WORKFLOW_STEP_TYPES].sort()).toEqual(BUILTIN_STEP_TYPES.map((s) => s.id).sort());
  });
});

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

describe('workflows/implement.yaml (T-06-35, 02 §3.1)', () => {
  it('đúng 02 §3.1: thứ tự bước, when, on_fail, budget, workspace, tham số approvePlan, ghiNho', () => {
    const w = implementRaw();
    expect(w).toMatchObject({
      schema: 'aidev/workflow@1',
      id: 'implement',
      input: { request: 'required' },
      params: { approvePlan: { type: 'boolean', default: false }, ghiNho: { type: 'boolean', default: true } },
      workspace: 'worktree',
      budget: { tokens: 2_000_000, minutes: 60 },
    });
    const steps = w['steps'] as { id: string; uses: string; when?: string; on_fail?: unknown; with?: Record<string, unknown> }[];
    expect(steps.map((s) => `${s.id}:${s.uses}`)).toEqual([
      'plan:agent', 'approve-plan:approval', 'code:agent', 'commit:git.commit', 'test:check', 'approve:approval', 'pr:git.pr', 'ghi-nho:agent',
    ]);
    expect(steps[0]?.with).toEqual({ role: 'planner', profile: 'read-only', prompt_file: 'prompts/plan.md' });
    expect(steps[1]).toMatchObject({ when: 'params.approvePlan', with: { show: ['plan'], on_changes: 'plan' } });
    expect(steps[2]?.with).toEqual({ role: 'implementer', profile: 'workspace-write', prompt_file: 'prompts/implement.md' });
    expect(steps[3]?.with).toEqual({ message: '{{session.title}}' });
    expect(steps[4]).toMatchObject({ with: { checks: ['unit'] }, on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } });
    expect(steps[5]?.with).toMatchObject({ show: ['diff', 'checks'], on_changes: 'code' });
    // F15 R34: mỗi session một lần, không tool, không kèm bài học cũ; hỏng thì session vẫn xong.
    expect(steps[7]).toMatchObject({
      when: 'params.ghiNho', on_fail: 'ignore',
      with: { role: 'assistant', profile: 'none', memory: 'off', summary: 'session', notes: true, prompt_file: 'prompts/ghi-nho.md' },
    });
    for (const s of steps.filter((x) => x.on_fail === undefined)) expect(s.on_fail, s.id).toBeUndefined();
  });

  it('validate 02 §3.8 (quy tắc 1–4, 6, 7) đạt; catalog nạp được (quy tắc 8: vai trò hợp profile)', () => {
    const raw = implementRaw();
    const bytes = fs.statSync(path.join(DIR, 'implement.yaml')).size;
    expect(validateWorkflow(raw, { ...opts, fileBytes: bytes })).toMatchObject({ ok: true });
    const bad: string[] = [];
    const cat = loadCatalog([{ file: 'implement.yaml', data: raw }], (f, r) => bad.push(`${f}: ${r}`));
    expect(bad).toEqual([]);
    expect(cat.get('implement')?.workflow.steps).toHaveLength(8);
  });

  it('quy tắc 6: có check trước git.pr, không khai báo policy tay (kernel chèn policy ngay trước pr); thiếu check → workflow thiếu điều kiện', () => {
    const w = implementRaw() as unknown as Workflow;
    const pr = w.steps.findIndex((s) => s.uses === 'git.pr');
    expect(w.steps.slice(pr + 1).map((s) => s.id)).toEqual(['ghi-nho']);
    expect(w.steps.slice(0, pr).some((s) => s.uses === 'check' || s.uses === 'review')).toBe(true);
    expect(w.steps.some((s) => s.uses === 'policy')).toBe(false);
    const manual = { ...w, steps: [...w.steps.slice(0, pr), { id: 'pol', uses: 'policy' }, ...w.steps.slice(pr)] };
    expect(validateWorkflow(manual, opts)).toMatchObject({ ok: false, issues: [{ rule: 6, code: 'policy_manual' }] });
  });

  it('prompt_file: tương đối, nằm trong workflows/, template chỉ trỏ gốc hợp lệ và bước đứng trước (quy tắc 4)', () => {
    const w = implementRaw() as unknown as Workflow;
    const inlined = {
      ...w,
      steps: w.steps.map((s) => {
        const file = (s.with as { prompt_file?: string } | undefined)?.prompt_file;
        if (file === undefined) return s;
        expect(path.isAbsolute(file) || file.split(/[\\/]/).includes('..'), file).toBe(false);
        const text = fs.readFileSync(path.join(DIR, file), 'utf8');
        expect(text.length).toBeGreaterThan(100);
        const { prompt_file: _drop, ...rest } = s.with as Record<string, unknown>;
        return { ...s, with: { ...rest, prompt: text } };
      }),
    };
    expect(validateWorkflow(inlined, opts)).toMatchObject({ ok: true });
    const implement = fs.readFileSync(path.join(DIR, 'prompts', 'implement.md'), 'utf8');
    expect(implement).toContain('{{session.request}}');
    expect(implement).toContain('{{steps.plan.output.finalText}}');
    expect(fs.readFileSync(path.join(DIR, 'prompts', 'plan.md'), 'utf8')).toContain('{{session.request}}');
    // Prompt của plan trỏ tới bước sau nó → quy tắc 4 bắt được (chứng minh phép thử trên có tác dụng).
    const wrong = { ...inlined, steps: inlined.steps.map((s, i) => (i === 0 ? { ...s, with: { ...(s.with as object), prompt: '{{steps.code.output.finalText}}' } } : s)) };
    expect(validateWorkflow(wrong, opts)).toMatchObject({ ok: false, issues: [{ rule: 4, code: 'step_not_before' }] });
  });

  it('budget theo trần app: 2 000 000 token, 60 phút (không vượt trần mặc định)', () => {
    const w = loadCatalog([{ file: 'implement.yaml', data: implementRaw() }]).get('implement')?.workflow as Workflow;
    const b = workflowBudget(w, defaultSettings());
    expect(b.tokens).toBe(Math.min(2_000_000, defaultSettings().budget.session.tokens));
    expect(b.minutes).toBe(60);
  });

  it('Xem trước (workflow.preview qua engine): 7 bước + policy tự chèn trước pr (T-02-07), when của approve-plan, on_fail của test → code', async () => {
    const providers = createProviderRegistry();
    providers.register(createFakeProvider({ script: echoScript }));
    const errors: unknown[] = [];
    const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, onError: (e) => errors.push(e) });
    engines.push(engine);
    const list = (await engine.dispatch({ apiVersion: 1, id: 'l', kind: 'query', name: 'workflow.list', input: {} } as never)) as { ok: boolean; output: { items: { id: string; workspace: string; input: { request: string }; fromPr?: unknown }[] } };
    expect(list.output.items.find((i) => i.id === 'implement')).toMatchObject({ workspace: 'worktree', input: { request: 'required' }, fromPr: { block: 'writes_files', checks: true } });
    const res = (await engine.dispatch({ apiVersion: 1, id: 'p', kind: 'query', name: 'workflow.preview', input: { id: 'implement' } } as never)) as {
      ok: boolean;
      output: { steps: { id: string; uses: string; when: string | null; onFail: unknown; skipped: boolean; auto: boolean }[]; budget: { tokens: number; minutes?: number } };
    };
    expect(res.ok).toBe(true);
    const steps = res.output.steps;
    expect(steps.map((s) => s.id)).toEqual(['plan', 'approve-plan', 'code', 'commit', 'test', 'approve', 'policy', 'pr', 'ghi-nho']);
    // approvePlan mặc định false → approve-plan bị gạch; chỉ bước policy lõi chèn có auto.
    expect(steps.filter((s) => s.skipped).map((s) => s.id)).toEqual(['approve-plan']);
    expect(steps.filter((s) => s.auto).map((s) => [s.id, s.uses])).toEqual([['policy', 'policy']]);
    expect(steps.find((s) => s.id === 'approve-plan')?.when).toBe('params.approvePlan');
    expect(steps.find((s) => s.id === 'test')?.onFail).toEqual({ goto: 'code', maxAttempts: 3, feedback: 'findings' });
    expect(steps.find((s) => s.id === 'pr')?.onFail).toBe('stop');
    expect(res.output.budget.minutes).toBe(60);
    expect(errors).toEqual([]);
  });

  it('T-06-36: implement hiện lại (engine nối prompt_file built-in): có trong workflow.list với cấu hình mặc định', async () => {
    expect(yamlWorkflowSource(DIR, () => {}).builtIns().map((f) => f.file)).toContain('implement.yaml');
    const errors: unknown[] = [];
    const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', onError: (e) => errors.push(e) });
    engines.push(engine);
    const list = (await engine.dispatch({ apiVersion: 1, id: 'l', kind: 'query', name: 'workflow.list', input: {} } as never)) as { output: { items: { id: string }[] } };
    expect(list.output.items.map((i) => i.id)).toEqual(expect.arrayContaining(['chat', 'implement', 'review-pr']));
    expect(errors).toEqual([]);
  });
});

describe('builtInPromptFile — nguồn prompt_file của workflow built-in (T-06-36, F05 R6)', () => {
  const scope = (source: WorkflowSource) => ({ projectId: null, entry: { workflow: {} as Workflow, source, hash: '' } });

  it('đọc file trong thư mục workflow; workflow user / project → null (không phải nguồn của nó)', async () => {
    const read = builtInPromptFile(DIR);
    expect(await read(scope('built-in'), 'prompts/plan.md')).toBe(fs.readFileSync(path.join(DIR, 'prompts', 'plan.md'), 'utf8'));
    expect(await read(scope('built-in'), 'prompts\\implement.md')).toContain('{{session.request}}');
    expect(await read(scope('project'), 'prompts/plan.md')).toBeNull();
    expect(await read(scope('user'), 'prompts/plan.md')).toBeNull();
  });

  it('từ chối: .., tuyệt đối, \\\\?\\, tên thiết bị Windows (kể cả có đuôi), ADS, thư mục, file không có; junction trỏ ra ngoài', async () => {
    const dir = tempHome('aidev prompts ');
    const outside = tempHome('aidev ngoài ');
    fs.writeFileSync(path.join(outside, 'secret.md'), 'BÍ MẬT');
    fs.mkdirSync(path.join(dir, 'p'));
    fs.writeFileSync(path.join(dir, 'p', 'ok.md'), 'được');
    fs.symlinkSync(outside, path.join(dir, 'lien-ket'), 'junction');
    const read = builtInPromptFile(dir);
    const s = scope('built-in');
    expect(await read(s, 'p/ok.md')).toBe('được');
    for (const bad of [
      '../x.md', 'p/../../x.md', path.join(outside, 'secret.md'), '\\\\?\\C:\\x.md', '\\\\.\\nul', 'nul', 'p/NUL.md', 'con.txt', 'com1',
      'lpt9.md', 'p/ok.md:stream', 'p', 'p/khong-co.md', 'lien-ket/secret.md', 'p/./ok.md', '',
    ]) {
      expect(await read(s, bad), bad).toBeNull();
    }
  });

  it('đọc tối đa PROMPT_FILE_MAX_BYTES + 1 byte (kernel thấy vượt trần → too_large)', async () => {
    const dir = tempHome('aidev prompts lớn ');
    fs.writeFileSync(path.join(dir, 'big.md'), 'a'.repeat(PROMPT_FILE_MAX_BYTES * 3));
    const text = await builtInPromptFile(dir)(scope('built-in'), 'big.md');
    expect(text?.length).toBe(PROMPT_FILE_MAX_BYTES + 1);
  });
});
