// T-15-32: `summary` lúc nạp và ở màn soạn (02 §3.8 quy tắc 11; F06 R21). Workflow ở đây do người dùng tự viết.
import { WorkflowSchema, type WorkflowSource } from '@aidev/contracts';
import { loadCatalog } from '@aidev/service-workflow-catalog';
import { expect, it } from 'vitest';

type Obj = Record<string, unknown>;
const step = (summary: string, over: Obj = {}): Obj => ({ id: 'tom-tat', uses: 'agent', with: { role: 'planner', profile: 'none', prompt: 'x', summary }, ...over });
const flow = (s: Obj): Obj => ({ schema: 'aidev/workflow@1', id: 'tu-viet', title: 'Tự viết', workspace: 'none', steps: [s] });

it('AC-06-60: dùng được ở mọi nguồn, cả workflow không có worktree', () => {
  for (const source of ['built-in', 'user', 'project'] as const satisfies readonly WorkflowSource[]) {
    for (const v of ['off', 'session']) {
      const skipped: string[] = [];
      loadCatalog([{ file: 'f.yaml', data: flow(step(v)) }], (_f, message) => void skipped.push(message), undefined, source);
      expect(skipped).toEqual([]);
    }
  }
});

it('bước chat, giá trị lạ, bước loại khác → lỗi có chỗ', () => {
  const issues = (s: Obj) => WorkflowSchema.safeParse(flow(s)).error?.issues.map((i) => [i.path.join('.'), i.message]);
  expect(issues(step('session', { loop: 'input' }))).toEqual([['steps.0.with.summary', 'summary_no_loop']]);
  expect(issues(step('off', { loop: 'input' }))).toBeUndefined();
  expect(issues(step('tatca'))?.[0]?.[0]).toBe('steps.0.with.summary');
  const skipped: string[] = [];
  loadCatalog([{ file: 'f.yaml', data: flow({ id: 'k', uses: 'check', with: { checks: ['unit'], summary: 'session' } }) }], (_f, m) => void skipped.push(m), undefined, 'user');
  expect(skipped).toHaveLength(1);
});
