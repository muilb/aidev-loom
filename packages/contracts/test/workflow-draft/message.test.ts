// T-05-43: tin "Soạn workflow" (F04 R12, AC-04-18): phần kèm vừa trần, khuôn đã bỏ chỗ AI không được dùng, ví dụ trong lời dặn đúng với bộ kiểm.
import { describe, expect, it } from 'vitest';
import {
  aiWorkflowSchemas, parseWhen, splitDraftMessage, templatePaths, WORKFLOW_DRAFT_LIMITS, WORKFLOW_FENCE, workflowJsonSchemas, workflowMessage, type WorkflowMessageInput,
} from '../../src/index.ts';

const base: WorkflowMessageInput = {
  schemas: workflowJsonSchemas(),
  text: 'Viết quy trình sửa lỗi', roles: [{ id: 'implementer', base: 'implementer' }, { id: 'nha-may', base: 'reviewer', label: 'Soát' }], checks: ['unit', 'lint'],
  project: { providers: ['claude'], requires: '>=0.3' }, workflows: [{ id: 'implement', title: 'Làm việc' }], budget: { tokens: 2_000_000, turns: 200, minutes: null },
};
const extra = (o: Partial<WorkflowMessageInput> = {}): string => splitDraftMessage(workflowMessage({ ...base, ...o }).text)?.attachment ?? '';
const data = (source: string, text: string) => new RegExp(`<data source="${source}">\\n([\\s\\S]*?)\\n</data>`).exec(text)?.[1]?.split('\n') ?? [];

describe('phần kèm của "Soạn workflow"', () => {
  it('câu người dùng đứng trước, tách lại đúng loại; phần kèm có tên khối, vai trò, check, luật của project, workflow đang có', () => {
    expect(splitDraftMessage(workflowMessage(base).text)).toMatchObject({ kind: 'workflow-draft', text: base.text });
    const text = extra();
    expect(text).toContain(`\`\`\`${WORKFLOW_FENCE}\n`);
    expect(['roles', 'checks', 'project', 'workflows'].map((s) => data(s, text))).toEqual([
      ['implementer: implementer', 'nha-may: reviewer, Soát'], ['unit', 'lint'], ['allowed providers: claude', 'application version: &gt;=0.3'], ['implement: Làm việc'],
    ]);
    expect(text).toMatch(/at most tokens 2000000, turns 200\./);
  });

  it('F05 R12: sửa workflow đang có thì giữ nguyên những gì nó đã có, chỉ không thêm; không có câu cấm nào nói ngược lại', () => {
    const text = extra();
    expect(text).toMatch(/Changing an existing workflow: whatever its text already has stays as it is/);
    expect(text).toMatch(/Never add a model, a policy/);
    expect(text).not.toMatch(/Never choose a model/);
  });

  it('project chưa có checks.yaml, không ràng buộc gì → nói rõ, không có khung luật rỗng', () => {
    const text = extra({ checks: null, project: undefined });
    expect(text).toContain('has no .aidev/checks.yaml yet');
    expect(data('project', text)).toEqual([]);
  });

  it('không vượt 16 000 ký tự; thiếu chỗ thì cắt workflow đang có trước, khuôn và luật chạy còn nguyên', () => {
    const fixed = extra().split('Roles (id')[0] ?? '';
    const workflows = Array.from({ length: 500 }, (_, i) => ({ id: `flow-${i}`, title: 'y'.repeat(200) }));
    const roles = Array.from({ length: 200 }, (_, i) => ({ id: `r-${i}`, base: 'implementer', label: 'z'.repeat(80) }));
    for (const o of [{ workflows }, { workflows, roles }, { workflows, roles, checks: roles.map((r) => r.label + r.id) }]) {
      const text = extra(o);
      expect(text.length).toBeLessThanOrEqual(WORKFLOW_DRAFT_LIMITS.attachment);
      expect(text.startsWith(fixed)).toBe(true);
      expect(text).toMatch(/more not shown/);
    }
    expect(data('roles', extra({ workflows }))).toHaveLength(2);
    expect(data('checks', extra({ workflows }))).toHaveLength(2);
    expect(fixed.length).toBeLessThan(WORKFLOW_DRAFT_LIMITS.attachment - 1_500);
  });

  it('F05 R14: danh sách file của quy trình có sẵn không bị cắt; hết chỗ thì cả tin quá trần', () => {
    const of = (n: number, text: string) => workflowMessage({ ...base, text, sources: Array.from({ length: n }, (_, i) => ({ path: `.claude/skills/quy-trinh-${i}/SKILL.md`, kind: 'doc' as const, bytes: 3_000, uses: [] })) });
    const [some, many] = [of(40, 'Soạn workflow'), of(60, 'a'.repeat(3_000))];
    expect(some.left).toBeGreaterThanOrEqual(0);
    expect(data('process', splitDraftMessage(some.text)?.attachment ?? '')).toHaveLength(40);
    expect([many.left < 0, many.text.match(/\/SKILL\.md: doc/g)?.length]).toEqual([true, 60]);
  });

  it('ví dụ trong luật chạy qua được bộ kiểm của app', () => {
    const rules = extra().split('How a workflow runs:')[1]?.split('JSON Schema of the workflow file')[0] ?? '';
    const whens = [...(rules.split('\n').find((l) => l.startsWith('- when:')) ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');
    expect(whens.length).toBeGreaterThanOrEqual(5);
    expect(whens.filter((w) => parseWhen(w) === null)).toEqual([]);
    const spots = templatePaths(rules.replace('<earlier id>', 'plan').replace('inside {{ }}', ''));
    expect([spots.bad, spots.paths.length]).toEqual([[], 5]);
  });
});

describe('khuôn gửi cho AI', () => {
  const all = JSON.stringify(aiWorkflowSchemas(workflowJsonSchemas()));
  const props = (uses: string) => Object.keys((aiWorkflowSchemas(workflowJsonSchemas()).steps[uses] as { properties?: object }).properties ?? {});

  it('F05 R12: nhờ sửa workflow đang có thì AI gửi trọn bản mới, giữ id và đường dẫn prompt; ngoài việc đó thì không dùng lại id', () => {
    const text = extra();
    expect(text).toMatch(/^- When the user asks to change one of the existing workflows .*complete new version: same id, same prompt paths, all its prompts/m);
    expect(text).toContain('Do not reuse an id, except to change that workflow:');
  });

  it('không có chỗ chọn model, `policy`, phần của chat; mọi loại bước và trường khác còn nguyên', () => {
    expect(Object.keys((aiWorkflowSchemas(workflowJsonSchemas()).schema as { properties: object }).properties)).not.toContain('policy');
    expect(props('agent')).toEqual(expect.arrayContaining(['role', 'profile', 'prompt_file']));
    expect(all).not.toContain('"chat"');
    const full = workflowJsonSchemas();
    expect(Object.keys(aiWorkflowSchemas(workflowJsonSchemas()).steps)).toEqual(Object.keys(full.steps));
    for (const uses of Object.keys(full.steps)) {
      const before = Object.keys((full.steps[uses] as { properties?: object }).properties ?? {});
      expect(props(uses)).toEqual(before.filter((k) => !['agent', 'policy', 'loop'].includes(k)));
    }
    expect(all.length).toBeLessThan(JSON.stringify(full).length);
  });
});
