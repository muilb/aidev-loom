import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AgentStepWithSchema,
  WorkflowSchema,
  agentSteps,
  checkSchemaVersion,
  evalWhen,
  parseWhen,
  templatePaths,
  validateWorkflow,
  type Workflow,
} from '../src/index.ts';
import { CHAT_LIKE_WORKFLOW, PARAMS_WORKFLOW } from '@aidev/contracts/testing';

const agent = (id: string, prompt = 'làm') => ({ id, uses: 'agent', with: { role: 'coder', profile: 'workspace-write', prompt } });
const wf = (steps: unknown[], extra: Record<string, unknown> = {}): unknown => ({ ...PARAMS_WORKFLOW, steps, ...extra });

// Registry giả: `agent` dùng schema thật, `checks.run` / `human.approve` / `fanout` có configSchema nhỏ.
const REGISTRY: Record<string, z.ZodType> = {
  agent: AgentStepWithSchema,
  'checks.run': z.strictObject({ set: z.string().optional() }),
  'human.approve': z.strictObject({ title: z.string() }),
  fanout: z.strictObject({ workflow: z.string() }),
};
const opts = { stepConfig: (uses: string) => REGISTRY[uses] };

describe('ngữ pháp when (02 §3.6)', () => {
  it('đường dẫn trơn, not, ==, != với literal', () => {
    expect(parseWhen('params.approvePlan')).toEqual({ op: 'truthy', path: 'params.approvePlan' });
    expect(parseWhen('not steps.plan.output.skip')).toEqual({ op: 'not', path: 'steps.plan.output.skip' });
    expect(parseWhen("params.level == 'high'")).toEqual({ op: '==', path: 'params.level', value: 'high' });
    expect(parseWhen('params.maxFiles != 10')).toEqual({ op: '!=', path: 'params.maxFiles', value: 10 });
    expect(parseWhen('steps.test.status == failed')).toEqual({ op: '==', path: 'steps.test.status', value: 'failed' });
  });

  it('cú pháp lạ → null', () => {
    for (const t of ['', 'a and b', 'params.x > 1', 'params.x ==', '(params.x)', "params.x == 'a"]) expect(parseWhen(t)).toBeNull();
  });

  it('eval: thiếu đường dẫn = falsy, so sánh nghiêm ngặt', () => {
    const root = { params: { approvePlan: true, maxFiles: 10, list: [] }, steps: { test: { status: 'failed' } } };
    const ev = (t: string) => {
      const e = parseWhen(t);
      if (!e) throw new Error(t);
      return evalWhen(e, root);
    };
    expect(ev('params.approvePlan')).toBe(true);
    expect(ev('params.missing')).toBe(false);
    expect(ev('not params.missing')).toBe(true);
    expect(ev('params.list')).toBe(false);
    expect(ev('params.maxFiles == 10')).toBe(true);
    expect(ev("params.maxFiles == '10'")).toBe(false);
    expect(ev('steps.test.status != passed')).toBe(true);
    expect(ev('params.missing == null')).toBe(true);
  });
});

describe('template (02 §3.5)', () => {
  it('lấy đường dẫn trong {{ }}; nội dung không phải đường dẫn → bad', () => {
    expect(templatePaths('Sửa {{ params.ticket }} theo {{steps.plan.output}}')).toEqual({ paths: ['params.ticket', 'steps.plan.output'], bad: [] });
    expect(templatePaths('{{ params.a | upper }} {{}}').bad).toEqual(['params.a | upper', '']);
  });

  it('chuỗi xấu (`{{` + 64 000 dấu cách, không đóng) chạy tuyến tính', () => {
    const t0 = Date.now();
    expect(templatePaths(`{{${' '.repeat(64_000)}`)).toEqual({ paths: [], bad: [] });
    expect(templatePaths(`{{${' '.repeat(64_000)}x`).paths).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(200);
  });
});

describe('WorkflowSchema Phase 2 — phong bì bước chung (02 §3.3)', () => {
  it('uses bất kỳ (tên step type), with tuỳ chọn; agent vẫn validate with ngay ở schema', () => {
    const steps = [agent('code'), { id: 'test', uses: 'checks.run' }, { id: 'ok', uses: 'human.approve', with: { title: 'Duyệt?' } }];
    expect(WorkflowSchema.safeParse(wf(steps)).success).toBe(true);
    expect(WorkflowSchema.safeParse(wf([{ id: 'x', uses: 'Checks.Run' }])).success).toBe(false);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: { role: 'coder', profile: 'workspace-write' } }])).success).toBe(false);
  });

  it('when, on_fail, timeout trên phong bì; loop chỉ cho agent', () => {
    const steps = [
      agent('code'),
      { id: 'test', uses: 'checks.run', when: 'params.approvePlan', timeout: 10, on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } },
      { ...agent('fix'), on_fail: 'continue' },
    ];
    expect(WorkflowSchema.safeParse(wf(steps)).success).toBe(true);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), when: 'a and b' }])).success).toBe(false);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), on_fail: { goto: 'a' } }])).success).toBe(false);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), on_fail: { goto: 'a', max_attempts: 21, feedback: 'none' } }])).success).toBe(false);
    expect(WorkflowSchema.safeParse(wf([{ id: 't', uses: 'checks.run', loop: 'input' }])).success).toBe(false);
  });

  it('AC-06-31 (một phần): with.skills nhận off / all / danh sách; giá trị khác bị từ chối', () => {
    for (const skills of ['off', 'all', ['review']]) {
      expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: { ...agent('a').with, skills } }])).success).toBe(true);
    }
    for (const skills of ['some', [], ['bad name']]) {
      expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: { ...agent('a').with, skills } }])).success).toBe(false);
    }
  });

  it('AC-06-35 (một phần): with.output_schema là object JSON Schema; memory, continue_session, project_instructions', () => {
    const w = { ...agent('a').with, output_schema: { type: 'object', properties: { ok: { type: 'boolean' } } }, memory: { level: 'deep' }, continue_session: true, project_instructions: false };
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: w }])).success).toBe(true);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: { ...w, output_schema: 'json' } }])).success).toBe(false);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: { ...w, memory: { level: 'max' } } }])).success).toBe(false);
    expect(WorkflowSchema.safeParse(wf([{ ...agent('a'), with: { ...w, memory: 'off' } }])).success).toBe(true);
  });

  it('agentSteps lọc bước agent, giữ kiểu with', () => {
    const w = WorkflowSchema.parse(wf([agent('code'), { id: 'test', uses: 'checks.run' }])) as Workflow;
    expect(agentSteps(w).map((s) => s.with.role)).toEqual(['coder']);
    expect(agentSteps(CHAT_LIKE_WORKFLOW).length).toBe(1);
  });
});

describe('validateWorkflow — khung 02 §3.8', () => {
  it('workflow đúng → ok', () => {
    const steps = [agent('plan'), agent('code', 'Làm theo {{steps.plan.output}} cho {{params.ticket}} ({{session.request}}, {{app.locale}})'), { id: 'test', uses: 'checks.run', when: "params.level == 'high'", on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } }];
    expect(validateWorkflow(wf(steps), opts)).toMatchObject({ ok: true });
  });

  it('quy tắc 1: sai schema', () => {
    const r = validateWorkflow({ ...CHAT_LIKE_WORKFLOW, color: 'red' }, opts);
    expect(r).toMatchObject({ ok: false, issues: [{ rule: 1, code: 'schema' }] });
  });

  it('quy tắc 2: step type chưa đăng ký / with sai configSchema', () => {
    const r = validateWorkflow(wf([{ id: 'x', uses: 'git.pr' }, { id: 'y', uses: 'human.approve', with: { titel: 'a' } }]), opts);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues[0]).toMatchObject({ rule: 2, code: 'unknown_step_type', path: ['steps', 0, 'uses'] });
      expect(r.issues.slice(1).every((i) => i.rule === 2 && i.code === 'invalid_with' && i.path[1] === 1)).toBe(true);
      expect(r.issues.length).toBeGreaterThan(1);
    }
  });

  it('quy tắc 3: goto phải là bước đứng trước', () => {
    const r = validateWorkflow(wf([{ ...agent('a'), on_fail: { goto: 'b', max_attempts: 2, feedback: 'none' } }, agent('b')]), opts);
    expect(r).toMatchObject({ ok: false, issues: [{ rule: 3, code: 'goto_not_before', path: ['steps', 0, 'on_fail', 'goto'] }] });
  });

  it('quy tắc 4: tham chiếu tham số chưa khai, bước sau, gốc lạ, template hỏng', () => {
    const r = validateWorkflow(wf([agent('a', '{{params.nope}} {{steps.b.output}} {{env.HOME}} {{ x | y }}'), { ...agent('b'), when: 'steps.a.foo' }]), opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.code).sort()).toEqual(['bad_root', 'bad_step_ref', 'step_not_before', 'template_syntax', 'unknown_param']);
  });

  it('quy tắc 4: item / index chỉ có trong workflow của fanout', () => {
    expect(validateWorkflow(wf([agent('a', '{{item.path}} {{index}}')]), opts).ok).toBe(false);
    expect(validateWorkflow(wf([agent('a', '{{item.path}} {{index}}')]), { ...opts, inFanout: true }).ok).toBe(true);
  });

  it('quy tắc 7: file quá lớn, quá số bước, fanout lồng', () => {
    expect(validateWorkflow(wf([agent('a')]), { ...opts, fileBytes: 64 * 1024 + 1 })).toMatchObject({ ok: false, issues: [{ rule: 7, code: 'file_too_large' }] });
    const many = Array.from({ length: 31 }, (_, i) => agent(`s${i}`));
    expect(validateWorkflow(wf(many), opts)).toMatchObject({ ok: false, issues: [{ rule: 7, code: 'limit' }] });
    const fan = wf([{ id: 'f', uses: 'fanout', with: { workflow: 'x' } }]);
    expect(validateWorkflow(fan, opts).ok).toBe(true);
    expect(validateWorkflow(fan, { ...opts, inFanout: true })).toMatchObject({ ok: false, issues: [{ rule: 7, code: 'nested_fanout' }] });
  });
});

describe('phiên bản schema .aidev/* (02 §3.9b)', () => {
  it('major hỗ trợ → ok; thiếu / sai loại → invalid', () => {
    expect(checkSchemaVersion({ schema: 'aidev/workflow@1' }, 'workflow')).toEqual({ ok: true, major: 1 });
    expect(checkSchemaVersion({}, 'workflow')).toMatchObject({ ok: false, reason: 'missing' });
    expect(checkSchemaVersion({ schema: 'aidev/checks@1' }, 'workflow')).toMatchObject({ ok: false, reason: 'wrong_kind', effect: 'invalid' });
    expect(checkSchemaVersion({}, 'guards')).toMatchObject({ ok: false, reason: 'missing', effect: 'block_project' });
  });

  it('major lạ: file chức năng bị bỏ qua, file ràng buộc chặn project', () => {
    expect(checkSchemaVersion({ schema: 'aidev/workflow@2' }, 'workflow')).toEqual({ ok: false, reason: 'unsupported_major', major: 2, effect: 'skip_file' });
    expect(checkSchemaVersion({ schema: 'aidev/policy@3' }, 'policy')).toEqual({ ok: false, reason: 'unsupported_major', major: 3, effect: 'block_project' });
  });
});
