// T-05-17: khai báo lệnh soạn workflow, topic `workflows` và hai event (F05 R2–R11, plan F05 §12.4).
import { describe, expect, it } from 'vitest';
import {
  ENGINE_COMMANDS, ENGINE_QUERIES, TopicSchema, WORKFLOW_EDIT_ERROR_REASONS, WORKFLOW_EDIT_LIMITS, WORKFLOW_LIMITS, WORKFLOW_TRUST_LIMITS, WorkflowPromptPathSchema,
  apiEndpoint, apiError, ApiErrorSchema, apiKind, domainEventPayloadSchema, topicEventSchema, workflowDraftHashInput, WorkflowSchema, workflowPromptGaps,
} from '../src/index.ts';

const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const H = 'a'.repeat(64);
const YAML = 'schema: aidev/workflow@1\nid: implement-strict\n';
const input = (name: string, v: unknown): boolean | undefined => apiEndpoint(name)?.input.safeParse(v).success;
const output = (name: string, v: unknown): boolean | undefined => apiEndpoint(name)?.output.safeParse(v).success;

it('đủ lệnh của plan F05 §12.4; validate và dryRun là query vì không ghi gì', () => {
  const kinds = Object.fromEntries(['schema', 'source', 'promptFile', 'validate', 'dryRun', 'save', 'delete', 'export'].map((n) => [n, apiKind(`workflow.${n}`)]));
  expect(kinds).toEqual({ schema: 'query', source: 'query', promptFile: 'query', validate: 'query', dryRun: 'query', save: 'command', delete: 'command', export: 'command' });
});

describe('workflow.validate', () => {
  const issue = { severity: 'error', code: 'unknown_step_type', path: ['steps', 3, 'uses'], line: 5, column: 11, message: 'x', suggestion: 'check' };

  it('AC-05-06 (một phần: contract): bản quá trần của file vẫn gửi được để engine báo lỗi, cùng một chữ cho validate, save và dryRun', () => {
    const big = 'a'.repeat(WORKFLOW_LIMITS.maxFileBytes + 1);
    expect(input('workflow.validate', { yaml: big })).toBe(true);
    expect(input('workflow.save', { yaml: big, prompts: [], expectedHash: null })).toBe(true);
    expect(input('workflow.dryRun', { yaml: big, scenario: {} })).toBe(true);
    expect(input('workflow.validate', { yaml: 'a'.repeat(WORKFLOW_EDIT_LIMITS.text + 1) })).toBe(false);
  });

  it('AC-05-02 (một phần: contract): lỗi mang số dòng, số cột từ 1 và gợi ý; không đọc được bước thì phải có ít nhất một lỗi', () => {
    expect(output('workflow.validate', { issues: [issue], steps: null })).toBe(true);
    expect(output('workflow.validate', { issues: [{ ...issue, line: 0 }], steps: null })).toBe(false);
    const { column: _, ...noColumn } = issue;
    expect(output('workflow.validate', { issues: [noColumn], steps: null })).toBe(false);
    const ends = [{ line: 5, column: 15 }, { line: 6, column: 1 }, { line: 5, column: 10 }, { line: 4, column: 99 }];
    expect(ends.map((end) => output('workflow.validate', { issues: [{ ...issue, end }], steps: null }))).toEqual([true, true, false, false]);
    expect(output('workflow.validate', { issues: [], steps: null })).toBe(false);
    expect(output('workflow.validate', { issues: [{ ...issue, severity: 'warning' }], steps: null })).toBe(false);
    expect(output('workflow.validate', { issues: [{ ...issue, severity: 'warning' }], steps: [] })).toBe(true);
  });
});

describe('source, params và labels của bản đang soạn (T-05-37)', () => {
  it('source không bắt buộc; vắng thì đầu vào đọc ra y như trước, không tự thêm trường; lưu không nhận source', () => {
    for (const [name, i] of [['workflow.validate', { yaml: YAML }], ['workflow.dryRun', { yaml: YAML, scenario: { params: {}, fail: {}, labels: {} } }]] as const) {
      expect(apiEndpoint(name)?.input.parse(i)).toEqual(i);
      expect(['built-in', 'user', 'project', 'khac'].map((source) => input(name, { ...i, source }))).toEqual([true, true, true, false]);
    }
    expect(input('workflow.save', { yaml: YAML, prompts: [], expectedHash: null, source: 'built-in' })).toBe(false);
  });

  it('params và labels không bắt buộc, chỉ đi kèm khi đọc được các bước; nhãn đúng dạng và đủ chỗ cho 50 phương án cùng `other`', () => {
    const params = { nhanh: { type: 'boolean', default: false } };
    const labels = { classify: ['docs', 'code', 'other'] };
    const issues = [{ severity: 'error', code: 'x', path: [], line: 1, column: 1, message: 'x' }];
    expect(output('workflow.validate', { issues: [], steps: [], params, labels })).toBe(true);
    expect([{ params }, { labels }].map((o) => output('workflow.validate', { issues, steps: null, ...o }))).toEqual([false, false]);
    const many = (n: number) => ({ classify: Array.from({ length: n }, (_, i) => `n${i}`) });
    expect([many(0), many(51), many(52), { classify: ['Có dấu'] }].map((l) => output('workflow.validate', { issues: [], steps: [], labels: l }))).toEqual([false, true, false, false]);
  });
});

describe('mở file prompt đang có trên đĩa (T-05-38)', () => {
  it('workflow.promptFile chỉ nhận đường dẫn trong thư mục, không nhận file workflow; usedBy null = không biết chắc', () => {
    expect(['prompts/a.md', '../a.md', 'C:/a.md', 'a.yaml'].map((path) => input('workflow.promptFile', { path }))).toEqual([true, false, false, false]);
    expect([['fix'], [], null, undefined].map((usedBy) => output('workflow.promptFile', { text: '', hash: H, usedBy }))).toEqual([true, true, true, false]);
  });

  it('save: opened không bắt buộc, vắng thì đọc ra y như trước; chỉ nêu file có trong prompts, không trùng', () => {
    const base = { yaml: YAML, prompts: [{ path: 'prompts/a.md', text: 'x' }], expectedHash: null };
    expect(apiEndpoint('workflow.save')?.input.parse(base)).toEqual(base);
    const opened = (...paths: string[]) => input('workflow.save', { ...base, opened: paths.map((path) => ({ path, hash: H })) });
    expect([opened(), opened('prompts/A.md'), opened('prompts/b.md'), opened('prompts/a.md', 'prompts/A.md')]).toEqual([true, true, false, false]);
    expect(input('workflow.save', { ...base, opened: [{ path: 'prompts/a.md' }] })).toBe(false);
  });
});

describe('file prompt', () => {
  it('chỉ nhận đường dẫn tương đối nằm trong thư mục, không ký tự ẩn hay ký tự Windows cấm', () => {
    const good = ['prompts/lint.md', 'lint.md', 'prompts/日本語 của tôi.md', '.ghi-chu/..a.md'];
    const bad = ['', '/a.md', 'a//b.md', '../a.md', 'prompts/../a.md', './a.md', 'a/.', 'a/..', 'C:/a.md', 'a.md:x', 'a\\b.md', 'a\u202e.md', 'a\n.md', 'a?.md', 'a/'];
    expect([...good, ...bad].filter((p) => WorkflowPromptPathSchema.safeParse(p).success)).toEqual(good);
  });

  const save = (prompts: { path: string; text: string }[]) => input('workflow.save', { yaml: YAML, prompts, expectedHash: H });

  it('save: không đè lên file workflow, không hai tên chỉ khác hoa thường, đúng trần tính theo byte', () => {
    const p = (path: string, text = 'x') => ({ path, text });
    expect(save([p('prompts/a.md'), p('prompts/b.md')])).toBe(true);
    expect(save([p('prompts/a.md'), p('prompts/A.md')])).toBe(false);
    expect(['implement.yaml', 'x.YML'].map((f) => save([p(f)]))).toEqual([false, false]);
    const half = WORKFLOW_TRUST_LIMITS.promptBytes / 2;
    expect([save([p('a.md', 'é'.repeat(half))]), save([p('a.md', 'é'.repeat(half + 1))])]).toEqual([true, false]);
    const full = (n: number) => Array.from({ length: n }, (_, i) => p(`p${i}.md`, 'x'.repeat(WORKFLOW_TRUST_LIMITS.promptBytes)));
    expect([save(full(4)), save(full(5))]).toEqual([true, false]);
  });
});

describe('luật tên file prompt', () => {
  const ok = (path: string) => input('workflow.save', { yaml: YAML, prompts: [{ path, text: 'x' }], expectedHash: null });

  it.each(['a.md.', 'a.md ', 'a.md. .', 'a.md\u00a0', 'prompts./a.md', 'prompts /a.md', 'x/y. /a.md', '...'])('từ chối phần tên kết thúc bằng dấu chấm hay khoảng trắng: %j', (p) => {
    expect(ok(p)).toBe(false);
  });

  const names = ['CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$', ...['COM', 'LPT'].flatMap((n) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `${n}${i}`))];
  it.each(names)('từ chối tên dành riêng %s: chữ thường, có đuôi, nhiều đuôi, ở thư mục', (n) => {
    const paths = [n, n.toLowerCase(), `${n}.md`, `${n.toLowerCase()}.x.md`, `${n} .md`, `prompts/${n}.md`, `${n}/a.md`, `${n}.d/a.md`];
    expect(paths.filter(ok)).toEqual([]);
  });

  it('nhận tên chỉ giống một phần', () => {
    const good = ['console.md', 'nullable.md', 'com.md', 'com10.md', 'lpt.md', 'a.con', 'aux-1.md', 'prompts/my con.md', ' a.md', '.a.md'];
    expect(good.filter((p) => !ok(p))).toEqual([]);
  });
});

it('save phải gửi đủ và đúng các file prompt mà workflow dùng: nêu tên file thiếu, file thừa', () => {
  const step = (id: string, prompt_file: string) => ({ id, uses: 'agent', with: { role: 'coder', profile: 'workspace-write', prompt_file } });
  const w = WorkflowSchema.parse({
    schema: 'aidev/workflow@1', id: 'fix', title: 'x', input: { request: 'required' },
    steps: [step('a', 'prompts/a.md'), step('b', 'prompts\\b.md'), step('c', 'prompts/a.md'), { id: 'commit', uses: 'git.commit' }],
  });
  const gaps = (...paths: string[]) => workflowPromptGaps(w, paths.map((path) => ({ path })));
  expect(gaps('prompts/a.md', 'prompts/b.md')).toEqual({ missing: [], extra: [] });
  expect(gaps('prompts/a.md')).toEqual({ missing: ['prompts/b.md'], extra: [] });
  expect(gaps('prompts/a.md', 'prompts/b.md', 'cu.md')).toEqual({ missing: [], extra: ['cu.md'] });
  expect(gaps('Prompts/A.md', 'prompts/B.MD')).toEqual({ missing: [], extra: [] });
  expect(gaps('PROMPTS/a.md').missing).toEqual(['prompts/b.md']);
  const details = { missing: gaps().missing.join('\n'), extra: '' };
  expect(ApiErrorSchema.safeParse(apiError('validation_failed', 'x', { reason: 'prompts_mismatch', details })).success).toBe(true);
  expect(input('workflow.save', { yaml: YAML, expectedHash: null })).toBe(false);
});

it('save cần nói rõ tạo mới (null) hay sửa bản nào; source và export của project cần projectId', () => {
  expect(input('workflow.save', { yaml: YAML, prompts: [], expectedHash: null })).toBe(true);
  expect(input('workflow.save', { yaml: YAML, prompts: [] })).toBe(false);
  expect(input('workflow.delete', { id: 'implement-strict', expectedHash: null })).toBe(false);
  for (const [name, extra] of [['workflow.source', {}], ['workflow.export', { targetDir: 'C:\\x' }]] as const) {
    expect(input(name, { id: 'fix', source: 'user', ...extra })).toBe(true);
    expect(input(name, { id: 'fix', source: 'project', ...extra })).toBe(false);
    expect(input(name, { id: 'fix', source: 'project', projectId: PID, ...extra })).toBe(true);
  }
});

it('mã băm của bản soạn đổi theo chú thích và prompt, không theo thứ tự prompt', () => {
  const a = { path: 'a.md', text: '1' };
  const b = { path: 'b.md', text: '2' };
  const base = workflowDraftHashInput({ yaml: YAML, prompts: [a, b] });
  expect(workflowDraftHashInput({ yaml: YAML, prompts: [b, a] })).toBe(base);
  expect(workflowDraftHashInput({ yaml: `${YAML}# chú thích\n`, prompts: [a, b] })).not.toBe(base);
  expect(workflowDraftHashInput({ yaml: YAML, prompts: [a, { ...b, text: '3' }] })).not.toBe(base);
});

it('AC-05-11 (một phần: contract): kịch bản chạy thử nhận nhãn hoặc "không chắc"; kết quả giữ thứ tự và lý do dừng', () => {
  const parsed = ENGINE_QUERIES['workflow.dryRun'].input.parse({ yaml: YAML, scenario: { fail: { test: 2 }, labels: { classify: null } } });
  expect(parsed.scenario).toEqual({ params: {}, fail: { test: 2 }, labels: { classify: null } });
  expect(input('workflow.dryRun', { yaml: YAML, scenario: { fail: { test: 0 } } })).toBe(false);
  const runs = [{ stepId: 'classify', attempt: 1, result: 'passed', label: null }, { stepId: 'docs', attempt: 1, result: 'skipped', dependsOnResult: true }];
  expect(output('workflow.dryRun', { runs, end: { state: 'failed', reason: 'stuck' } })).toBe(true);
  expect(output('workflow.dryRun', { runs, end: { state: 'running', reason: null } })).toBe(false);
});

it('lý do lỗi đi được trong ApiError', () => {
  for (const reason of WORKFLOW_EDIT_ERROR_REASONS) expect(ApiErrorSchema.safeParse(apiError('conflict', 'x', { reason })).success).toBe(true);
});

it('topic workflows: báo id đã đổi, danh sách rỗng khi không rõ', () => {
  expect(TopicSchema.safeParse('workflows').success).toBe(true);
  const ok = (ids: string[]) => topicEventSchema('workflows').safeParse({ type: 'workflows_changed', ids }).success;
  expect([ok([]), ok(['implement-strict']), ok(['../x'])]).toEqual([true, true, false]);
});

it('event workflow_saved, workflow_deleted chỉ có id và mã băm, không có nội dung', () => {
  const ok = (type: 'workflow_saved' | 'workflow_deleted', v: object) => domainEventPayloadSchema(type)?.safeParse(v).success;
  expect(ok('workflow_saved', { id: 'fix', hash: H, cause: 'editor' })).toBe(true);
  expect(ok('workflow_saved', { id: 'fix', hash: H, cause: 'editor', yaml: YAML })).toBe(false);
  expect(ok('workflow_deleted', { id: 'fix', hash: H })).toBe(true);
  expect(ENGINE_COMMANDS['workflow.delete'].output.safeParse({ ok: true }).success).toBe(true);
});
