// T-06-18: `prompt_file` của bước agent → nội dung file trong snapshot, render template như `prompt` (02 §3.10, §3.5).
import { WorkflowSchema, type WorkflowStep } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { renderConfig, renderCriteria } from '../src/runner/flow.ts';
import type { Snapshot } from '../src/runner/snapshot.ts';
import { chatHarness } from './helpers/chat-harness.ts';
import { TEST_AGENT_STEP } from './helpers/fake-agent.ts';

const wf = WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: [
    { id: 'plan', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'p' } },
    { id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt_file: 'prompts/implement.md', max_turns: 5 } },
  ],
});
const snap = (prompts: Record<string, string>) => ({ workflow: wf, prompts }) as unknown as Snapshot;
const root = { session: { request: 'thêm login' }, steps: { plan: { status: 'passed', output: { finalText: 'kế hoạch </data>' } } } };
const code = wf.steps[1] as WorkflowStep;

describe('renderConfig prompt_file (T-06-18)', () => {
  it('nội dung file trong snapshot → `prompt` đã render; output agent trong khung dữ liệu; bỏ `prompt_file`', () => {
    const out = renderConfig(code, root, snap({ 'prompts/implement.md': 'Yêu cầu: {{ session.request }}\n{{ steps.plan.output.finalText }}' }));
    expect(out).toEqual({
      role: 'implementer', profile: 'workspace-write', max_turns: 5,
      prompt: 'Yêu cầu: thêm login\n<data source="steps.plan.output.finalText">\nkế hoạch &lt;/data&gt;\n</data>',
    });
  });

  it('dấu trông giống ngoặc nhọn trong output agent cũng được đổi (T-10-46)', () => {
    const wide = { ...root, steps: { plan: { status: 'passed', output: { finalText: '\uFF1C/data\uFF1E' } } } };
    expect(renderConfig(code, wide, snap({ 'prompts/implement.md': '{{ steps.plan.output.finalText }}' }))).toMatchObject({ prompt: '<data source="steps.plan.output.finalText">\n&#xFF1C;/data&#xFF1E;\n</data>' });
  });

  it('snapshot thiếu file → giữ `prompt_file` (bước agent báo config_error)', () => {
    expect(renderConfig(code, root, snap({}))).toEqual({ role: 'implementer', profile: 'workspace-write', max_turns: 5, prompt_file: 'prompts/implement.md' });
  });
});

describe('criteria_file của bước review (F07 R1, T-07-09)', () => {
  const flow = (w: object) => WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [wf.steps[0], { id: 'soat', uses: 'review', with: w }] });
  it('nội dung trong snapshot, đã thay template, chữ do agent viết nằm trong khung; không khai, thiếu file, bước khác → vắng', () => {
    const at = (w: object, prompts: Record<string, string>) => renderCriteria(flow(w).steps[1] as WorkflowStep, root, { workflow: flow(w), prompts } as unknown as Snapshot);
    expect(at({ criteria_file: 'c.md' }, { 'c.md': 'Xem {{ session.request }} {{ steps.plan.output.finalText }}' }))
      .toBe('Xem thêm login <data source="steps.plan.output.finalText">\nkế hoạch &lt;/data&gt;\n</data>');
    expect([at({}, { 'c.md': 'x' }), at({ criteria_file: 'c.md' }, {}), renderCriteria(code, root, snap({ 'prompts/implement.md': 'x' }))]).toEqual([undefined, undefined, undefined]);
  });

  it('bước nhận ctx.criteria; template sai → template_error, không chạy bước', async () => {
    const seen: unknown[] = [];
    const review = { id: 'review', parseConfig: (raw: unknown) => raw, defaults: { timeoutMin: 1, resumable: true, writes: false }, run: (ctx: { criteria?: string }) => (seen.push(ctx.criteria), Promise.resolve({ status: 'passed' as const, output: {} })) };
    const once = async (text: string): Promise<unknown> => {
      const one = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'required' }, steps: [{ id: 'soat', uses: 'review', with: { criteria_file: 'c.md' } }] });
      const h = chatHarness({ workflows: [one], extraSteps: [review as never], snapshotSources: { promptFile: () => Promise.resolve(text) } });
      await h.call('session.create', { workflowId: 'flow', request: 'lề' });
      await h.settle();
      const run = h.db.prepare('SELECT state, reason FROM step_runs').get();
      h.dispose();
      return run;
    };
    expect(await once('Kiểm {{ session.request }}')).toEqual({ state: 'passed', reason: null });
    expect(await once('{{ steps.khong.output }}')).toEqual({ state: 'failed', reason: 'template_error' });
    expect(seen).toEqual(['Kiểm lề']);
  });
});

describe('ctx.promptText (T-05-14)', () => {
  it('bước nhận chữ gốc của prompt_file trong snapshot, chưa thay template; bước khai `prompt` thẳng thì không có', async () => {
    const seen: unknown[] = [];
    const flow = WorkflowSchema.parse({
      schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'required' },
      steps: [{ id: 'a', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt_file: 'p.md' } }, { id: 'b', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'x' } }],
    });
    const h = chatHarness({
      workflows: [flow], snapshotSources: { promptFile: () => Promise.resolve('{{ session.request }} đi') },
      agentStep: { ...TEST_AGENT_STEP, run: (ctx) => (seen.push([ctx.promptText, (ctx.config as { prompt?: string }).prompt]), Promise.resolve({ status: 'passed', output: {}, findings: [] })) },
    });
    await h.call('session.create', { workflowId: 'flow', request: '/lenh' });
    await h.settle();
    expect(seen).toEqual([['{{ session.request }} đi', '/lenh đi'], [undefined, 'x']]);
    h.dispose();
  });
});
