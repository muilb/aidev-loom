// T-06-18: `prompt_file` của bước agent → nội dung file trong snapshot, render template như `prompt` (02 §3.10, §3.5).
import { WorkflowSchema, type WorkflowStep } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { renderConfig } from '../src/runner/flow.ts';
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
