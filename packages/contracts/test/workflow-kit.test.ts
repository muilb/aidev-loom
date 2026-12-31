// T-05-51: khai báo phần nhập kit (F05 R14).
import { describe, expect, it } from 'vitest';
import {
  apiEndpoint, apiKind, kitItemImportable, kitItemPreselected, kitListProblems, kitOverLimit, WORKFLOW_KIT_LIMITS, WORKFLOW_KIT_LIST_LIMITS, WorkflowKitListSchema,
} from '../src/index.ts';

const H = 'a'.repeat(64);
const input = (name: string, v: unknown): boolean | undefined => apiEndpoint(name)?.input.safeParse(v).success;
const output = (name: string, v: unknown): boolean | undefined => apiEndpoint(name)?.output.safeParse(v).success;
const issue = (severity: 'error' | 'warning', code: string) => ({ severity, code, path: ['steps', 0], line: 5, column: 11, message: 'x' });

describe('workflow.kitCheck, workflow.kitImport', () => {
  const row = { path: 'kit/a.yaml', id: 'a1', issues: [], needs: [], more: 0, clashes: [] };
  const check = (items: unknown[], extra = {}) => output('workflow.kitCheck', { hash: H, items, left: 0, existing: 0, ...extra });

  it('AC-05-25 (khai báo): kiểm là query, chép là command; thiếu vai trò vẫn chép được, sai goto thì không', () => {
    expect(['workflow.kitCheck', 'workflow.kitImport'].map(apiKind)).toEqual(['query', 'command']);
    const needsRole = { ...row, needs: [issue('error', 'role_undeclared')] };
    const badGoto = { ...row, path: 'b.yaml', id: 'b1', issues: [issue('error', 'unknown_goto')] };
    expect(check([row, needsRole])).toBe(false);
    expect(check([{ ...row, path: 'c.yml', id: 'c1' }, needsRole, badGoto])).toBe(true);
    expect([row, needsRole, badGoto].map(kitItemImportable)).toEqual([true, true, false]);
  });

  it('file không đọc được id phải có lỗi và không chép được; quá trần lỗi thì cắt, đếm ở more', () => {
    expect(check([{ ...row, id: null }])).toBe(false);
    const broken = { ...row, id: null, issues: [issue('error', 'invalid_yaml')] };
    expect(check([broken])).toBe(true);
    expect(kitItemImportable(broken)).toBe(false);
    const many = (n: number) => Array.from({ length: n }, () => issue('warning', 'x'));
    expect([20, 21].map((n) => check([{ ...row, needs: many(n), more: 3 }]))).toEqual([true, false]);
  });

  it('AC-05-27 (khai báo): dòng trùng tên không được chọn sẵn nhưng chép được sau khi đổi tên', () => {
    const clashed = { ...row, clashes: ['kit', 'built_in'] as ('kit' | 'built_in')[] };
    expect(check([clashed])).toBe(true);
    expect(check([{ ...row, clashes: ['kit', 'kit'] }])).toBe(false);
    expect([kitItemImportable(clashed), kitItemPreselected(clashed), kitItemPreselected(row)]).toEqual([true, false, true]);
    const skipped = ['kit', 'user', 'prompt', 'built_in', 'invalid', 'write_failed', 'khac'].map((reason) => output('workflow.kitImport', { imported: [], skipped: [{ path: 'a.yaml', id: 'a1', reason }] }));
    expect(skipped).toEqual([true, true, true, true, true, true, false]);
  });

  it('chọn dòng để chép: có mã lúc kiểm, ít nhất một dòng, không trùng file hay id; đường dẫn theo luật của Lưu', () => {
    const send = (items: unknown[], extra = {}) => input('workflow.kitImport', { dir: 'D:\\kit', hash: H, items, ...extra });
    const a = { path: 'a.yaml', id: 'a1' };
    expect(send([a, { path: 'con/b.yml', id: 'b1' }])).toBe(false);
    expect(send([a, { path: 'bo/b.yml', id: 'b1' }])).toBe(true);
    expect([[], [a, { path: 'A.YAML', id: 'b1' }], [a, { path: 'b.yaml', id: 'a1' }]].map((l) => send(l))).toEqual([false, false, false]);
    expect(['../a.yaml', 'C:/a.yaml', 'a.md', '/a.yaml'].map((path) => send([{ ...a, path }]))).toEqual([false, false, false, false]);
    expect(input('workflow.kitImport', { dir: 'D:\\kit', items: [a] })).toBe(false);
  });

  it('báo trước số workflow vượt 500', () => {
    expect([[498, 2], [498, 5], [0, 0]].map(([existing = 0, adding = 0]) => kitOverLimit({ existing }, adding))).toEqual([0, 3, 0]);
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ ...row, path: `f${i}.yaml` }));
    expect([WORKFLOW_KIT_LIMITS.workflows, WORKFLOW_KIT_LIMITS.workflows + 1].map((n) => check(rows(n), { left: 1 }))).toEqual([true, false]);
  });
});

describe('danh sách workflow của kit do AI trả về', () => {
  const entry = (id: string, more = {}) => ({ id, title: 'Chốt yêu cầu', does: 'Hỏi rồi ghi yêu cầu', files: ['.claude/commands/a.md'], fit: 'fit', reason: 'Đủ bước', ...more });
  const read = (...workflows: unknown[]) => WorkflowKitListSchema.parse({ workflows });
  const files = new Set(['.claude/commands/a.md', 'docs/b.md']);

  it('AC-05-30 (khai báo): id trùng, file nguồn không có thật → báo đúng mục', () => {
    expect(kitListProblems(read(entry('a1'), entry('b1', { after: ['a1'], files: ['docs/b.md'] })), files)).toEqual([]);
    expect(kitListProblems(read(entry('a1'), entry('a1', { files: ['docs/b.md', 'bia.md'] })), files)).toEqual([
      { item: 1, reason: 'duplicate_id', name: 'a1' },
      { item: 1, reason: 'unknown_file', name: 'bia.md' },
    ]);
  });

  it('thứ tự chạy trỏ tới workflow không có, hoặc thành vòng → báo; mục chỉ chờ một vòng thì không bị báo thay', () => {
    const list = read(entry('a1', { after: ['b1'] }), entry('b1', { after: ['a1'] }), entry('c1', { after: ['a1', 'la'] }), entry('d1', { after: ['d1'] }));
    expect(kitListProblems(list, files)).toEqual([
      { item: 0, reason: 'after_loop', name: 'a1' },
      { item: 1, reason: 'after_loop', name: 'b1' },
      { item: 2, reason: 'unknown_after', name: 'la' },
      { item: 3, reason: 'after_loop', name: 'd1' },
    ]);
  });

  it('khoá lạ bị bỏ qua, chữ giống khoá bị che; danh sách rỗng, quá trần hay thiếu file nguồn thì sai khuôn', () => {
    const secret = `ghp_${'a1B2'.repeat(9)}`;
    const [w] = read(entry('a1', { la: 1, does: `Dùng ${secret}` })).workflows;
    expect(w).toMatchObject({ id: 'a1', after: [] });
    expect(JSON.stringify(w)).not.toContain(secret);
    expect(w).not.toHaveProperty('la');
    const [problem] = kitListProblems(read(entry('a1', { files: [`${secret}.md`] })), files);
    expect(problem?.reason).toBe('unknown_file');
    expect(problem?.name).not.toContain(secret);
    const ok = (workflows: unknown[]) => WorkflowKitListSchema.safeParse({ workflows }).success;
    expect([[], [entry('a1', { files: [] })], [entry('a1', { fit: 'tot' })], Array.from({ length: WORKFLOW_KIT_LIST_LIMITS.items + 1 }, (_, i) => entry(`w${i}`))].map(ok)).toEqual([false, false, false, false]);
  });
});
