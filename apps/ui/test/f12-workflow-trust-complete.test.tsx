// @vitest-environment jsdom
// T-05-13 (F12 R2d, INV-21; review #542): màn tin cậy workflow hiện MỌI trường của workflow, vì mã nội dung được tin cậy tính trên cả
// file. `FULL` khai đủ mọi trường; test đầu so nó với schema của contracts, nên thêm trường mới vào DSL mà chưa thêm vào `FULL` là đỏ;
// test sau đòi mọi giá trị của `FULL` có trên màn, nên trường mới mà màn chưa hiện cũng đỏ.
import { AgentStepWithSchema, ReviewStepWithSchema, WORKFLOW_SCHEMA, WorkflowSchema, type Workflow, type WorkflowTrustInfo } from '@aidev/contracts';
import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n } from '../src/i18n/i18n.ts';
import { TrustContent } from '../src/screens/workflows/trust/TrustContent.tsx';
import { trustInfo } from './workflow-trust-fixture.ts';

afterEach(cleanup);

/** Mỗi giá trị khác nhau để tìm được đúng nó trên màn. */
const FULL: Workflow = {
  schema: WORKFLOW_SCHEMA,
  id: 'review-full',
  title: 'Tiêu đề đủ',
  description: 'Mô tả đủ',
  input: { request: 'required', label: 'Nhãn yêu cầu', help: 'Hướng dẫn yêu cầu' },
  params: {
    chuoi: { type: 'string', required: true, label: 'Nhãn chuỗi', help: 'Giúp chuỗi', default: 'mặc định chuỗi', pattern: '^mau$' },
    so: { type: 'integer', required: true, label: 'Nhãn số', help: 'Giúp số', default: 4711 },
    co: { type: 'boolean', required: true, label: 'Nhãn cờ', help: 'Giúp cờ', default: true },
    chon: { type: 'enum', required: true, label: 'Nhãn chọn', help: 'Giúp chọn', values: ['giá trị a', 'giá trị b'], default: 'giá trị b' },
    ds: { type: 'list', required: true, label: 'Nhãn ds', help: 'Giúp ds', items: 'string', default: ['mục một'] },
  },
  workspace: 'worktree',
  budget: { tokens: 123_457, turns: 37, minutes: 83 },
  policy: 'policy-nao-do',
  steps: [
    {
      id: 'lap-plan', uses: 'agent', when: 'params.co', timeout: 61, loop: 'input', on_fail: { goto: 'lap-plan', max_attempts: 7, feedback: 'findings' },
      with: {
        role: 'planner', profile: 'workspace-write', prompt: 'prompt viết tại chỗ', agent: { provider: 'claude', model: 'model-x', effort: 'high' }, effort: 'low', max_turns: 29, memory: { level: 'deep' },
        continue_session: true, output_schema: { type: 'object-la' }, skills: ['skill-a'], project_instructions: true,
      },
    },
    {
      id: 'code', uses: 'agent', fail_when: 'output.structured.ket_qua == hong',
      with: {
        role: 'coder', profile: 'read-only', prompt_file: 'prompts/full.md', agent: [{ provider: 'codex', model: 'model-y', effort: 'medium' }], changes: 'both', summary: 'session', notes: true,
        output_schema: { type: 'object', properties: { ket_qua: { type: 'string', enum: ['tot', 'hong'] } }, required: ['ket_qua'], additionalProperties: false },
      },
    },
    {
      id: 'soat', uses: 'review',
      with: {
        reviewers: [{ role: 'soat-csdl', agent: { provider: 'codex', model: 'model-z', effort: 'high' } }], parallel: true, diversity: 'provider',
        context: [{ text: 'ngữ cảnh soát' }, { files: ['docs/luat-*.md'] }], criteria_file: 'prompts/full.md', memory: { level: 'lean' },
        project_instructions: true, threshold: { max_critical: 13, max_major: 17, max_minor: 19, max_info: 31 },
      },
    },
    { id: 'pr', uses: 'git.pr', with: { title: 'Tiêu đề PR' } },
  ],
};

type Json = { properties?: Record<string, Json>; additionalProperties?: Json | boolean; items?: Json; anyOf?: Json[]; oneOf?: Json[]; allOf?: Json[] };

/** Mọi đường dẫn trường mà schema nhận; phần tử mảng và khoá tự đặt là `*`. */
function schemaPaths(s: Json, at = ''): string[] {
  const under = (k: string, v: Json) => [`${at}${k}`, ...schemaPaths(v, `${at}${k}.`)];
  return [
    ...Object.entries(s.properties ?? {}).flatMap(([k, v]) => under(k, v)),
    ...(typeof s.additionalProperties === 'object' && Object.keys(s.additionalProperties).length > 0 ? schemaPaths(s.additionalProperties, `${at}*.`) : []),
    ...(s.items ? schemaPaths(s.items, `${at}*.`) : []),
    ...[...(s.anyOf ?? []), ...(s.oneOf ?? []), ...(s.allOf ?? [])].flatMap((v) => schemaPaths(v, at)),
  ];
}
/** Đường dẫn trường có trong một giá trị; `free` = nhánh có khoá tự đặt (không theo schema). */
function valuePaths(v: unknown, free: readonly string[], at = ''): string[] {
  if (typeof v !== 'object' || v === null) return [];
  const own = Array.isArray(v) || free.includes(at);
  return Object.entries(v).flatMap(([k, x]) => [...(own ? [] : [`${at}${k}`]), ...valuePaths(x, free, `${at}${own ? '*' : k}.`)]);
}
const pathsOf = (schema: { toJSONSchema(o: { unrepresentable: 'any' }): unknown }) => [...new Set(schemaPaths(schema.toJSONSchema({ unrepresentable: 'any' }) as Json))].sort();

function show(workflow: Workflow, lang: 'vi' | 'ja' = 'vi') {
  const text = 'nội dung file';
  const info = trustInfo({
    workflow, notices: [], commands: [],
    prompts: [{ ...trustInfo().prompts[0], promptFile: 'prompts/full.md', text, bytes: new TextEncoder().encode(text).length } as never],
  });
  const { container } = render(
    <I18nextProvider i18n={createI18n(lang)}>
      <TrustContent info={info} />
    </I18nextProvider>,
  );
  return container;
}
const region = (root: HTMLElement, name: string) => root.querySelector(`section[aria-label="${name}"]`)?.textContent ?? '';

describe('File hướng dẫn của vai trò trên màn tin cậy (T-12-66, F12 R6d)', () => {
  const HEAD = 'File hướng dẫn của vai trò';
  const showRoles = (roles?: WorkflowTrustInfo['roles']) => {
    const { container } = render(
      <I18nextProvider i18n={createI18n('vi')}>
        <TrustContent info={trustInfo(roles ? { roles } : {})} />
      </I18nextProvider>,
    );
    return region(container, HEAD);
  };

  it('AC-12-48: toàn văn, ký tự ẩn hiện rõ, tên file, trạng thái và các bước dùng vai trò', () => {
    const text = 'Xem kỹ\u202e chỉ mục\n/plan';
    const shown = showRoles([{
      role: 'coder', instructions: 'roles/coder.md', status: 'complete', path: '.aidev/roles/coder.md', sha256: '4'.repeat(64), text,
      bytes: new TextEncoder().encode(text).length, trust: 'new', lastCommit: { sha: 'e'.repeat(40), author: 'Trần Lan' },
    }]);
    for (const part of ['Xem kỹ⟨U+202E⟩ chỉ mục', '/plan', 'coder', '.aidev/roles/coder.md', 'Trần Lan', 'Các bước dùng vai trò này: code']) expect(shown).toContain(part);
  });

  it('AC-12-49: file không đọc được → nói lý do, không có nội dung; không vai trò nào khai → không có mục này', () => {
    const vi = createI18n('vi');
    expect(showRoles([{ role: 'coder', instructions: 'roles/coder.md', status: 'unreadable', problem: 'missing' }])).toContain(vi.t('f12:workflowTrust.problem.missing'));
    expect(showRoles()).toBe('');
  });

  it('T-12-68: file không đọc được hay quá dài vẫn hiện đường dẫn; trên 8 KB thì lưu ý, đúng 8 KB thì không', () => {
    const vi = createI18n('vi');
    const bad = { role: 'coder', instructions: 'roles/coder.md' };
    expect(showRoles([{ ...bad, status: 'unreadable', problem: 'missing' }])).toContain('.aidev/roles/coder.md');
    expect(showRoles([{ ...bad, status: 'truncated', text: 'x', bytes: 70_000 }])).toContain('.aidev/roles/coder.md');
    const long = (bytes: number) => showRoles([{ ...bad, status: 'complete', path: '.aidev/roles/coder.md', sha256: '4'.repeat(64), text: 'x'.repeat(bytes), bytes, trust: 'new', lastCommit: { sha: 'e'.repeat(40), author: 'Lan' } }]);
    expect(long(8192)).not.toContain(vi.t('f12:workflowTrust.roleLong'));
    expect(long(8193)).toContain(vi.t('f12:workflowTrust.roleLong'));
  });
});

describe('Màn tin cậy workflow hiện đủ mọi trường (F12 R2d, INV-21)', () => {
  it('dữ liệu test khai đủ mọi trường của schema workflow và của `with` bước agent, bước review (thêm trường vào DSL → phải thêm vào đây)', () => {
    expect(WorkflowSchema.safeParse(FULL).error).toBeUndefined();
    const steps = FULL.steps.flatMap((s) => (s.uses === 'agent' ? [s.with] : []));
    const have = new Set(valuePaths(FULL, ['params.']).filter((p) => !p.startsWith('steps.*.with.')));
    expect(pathsOf(WorkflowSchema).filter((p) => !have.has(p))).toEqual([]);
    const withHave = new Set(steps.flatMap((w) => valuePaths(w, [])));
    expect(pathsOf(AgentStepWithSchema).filter((p) => !withHave.has(p))).toEqual([]);
    const review = new Set(FULL.steps.flatMap((s) => (s.uses === 'review' ? valuePaths(s.with, []) : [])));
    expect(pathsOf(ReviewStepWithSchema).filter((p) => !review.has(p))).toEqual([]);
    expect(pathsOf(ReviewStepWithSchema)).toEqual(expect.arrayContaining(['parallel', 'threshold.max_major', 'reviewers.*.role']));
    // Bộ duyệt schema không rỗng: thấy cả trường lồng trong union, mảng và khoá tự đặt.
    expect(pathsOf(WorkflowSchema)).toEqual(expect.arrayContaining(['policy', 'params.*.pattern', 'steps.*.on_fail.feedback', 'steps.*.timeout']));
    expect(pathsOf(AgentStepWithSchema)).toEqual(expect.arrayContaining(['memory.level', 'agent.model']));
  });

  it('AC-05-17: mọi chữ và số khai trong workflow có trên màn', () => {
    const text = show(FULL).textContent ?? '';
    const leaves: string[] = [];
    // Giá trị có câu riêng thay cho chữ trong file: kiểm ở test dưới.
    const SAID = new Set(['schema', 'required', 'request', 'loop', 'feedback']);
    const walk = (v: unknown, key = '') => {
      if (SAID.has(key)) return;
      if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k);
      else leaves.push(typeof v === 'boolean' ? `"${key}": ${v}` : String(v));
    };
    walk(FULL);
    expect(leaves.length).toBeGreaterThan(50);
    expect(leaves.filter((l) => !text.includes(l))).toEqual([]);
    for (const name of Object.keys(FULL.params ?? {})) expect(text).toContain(name);
  });

  it('cấu hình chung, tham số, thời gian chờ, lặp, phản hồi khi quay lại nói bằng câu đọc được', () => {
    const root = show(FULL);
    const settings = region(root, 'Cấu hình chung');
    for (const s of ['IDreview-full', 'worktree: chạy trong một worktree riêng', 'bắt buộc nhập', 'Nhãn yêu cầu', '123457 token · 37 lượt · 83 phút', 'Policy bổ sungpolicy-nao-do']) expect(settings).toContain(s);
    const params = region(root, 'Tham số');
    expect(params).toContain('chuoi (string) · bắt buộc');
    expect(params).toContain('"default": "mặc định chuỗi"');
    const steps = region(root, 'Các bước');
    for (const s of ['Thời gian chờ tối đa: 61 phút', 'sau mỗi lượt, bước chờ tin nhắn tiếp theo', 'agent nhận kèm các vấn đề mà bước này tìm ra']) expect(steps).toContain(s);
  });

  it('T-12-71: `fail_when` và `changes` nói bằng câu đọc được, vẫn có giá trị trong file; `changes` lạ thì hiện nguyên dạng', () => {
    const steps = region(show(FULL), 'Các bước');
    for (const s of ['Bước này chưa đạt khi câu trả lời của agent thoả điều kiện: output.structured.ket_qua == hong', 'phần đổi từ lần chạy trước (changes: both)']) expect(steps).toContain(s);
    expect(steps).not.toMatch(/"fail_when"|"changes"/);
    const [, code] = FULL.steps;
    for (const changes of ['off', 'session', 'round']) expect(region(show({ ...FULL, steps: [{ ...code, with: { ...code?.with, changes } }] } as Workflow), 'Các bước')).toContain(`(changes: ${changes})`);
    expect(region(show({ ...FULL, steps: [{ ...code, with: { ...code?.with, changes: 'moi' } }] } as unknown as Workflow), 'Các bước')).toContain('"changes": "moi"');
    expect(region(show(FULL, 'ja'), 'ステップ')).toContain('（changes: both）');
  });

  it('T-15-32: `summary` nói bằng câu đọc được; giá trị lạ thì hiện nguyên dạng', () => {
    const steps = region(show(FULL), 'Các bước');
    expect(steps).toContain('App đưa vào prompt một bản tóm tắt session');
    expect(steps).not.toContain('"summary"');
    const [, code] = FULL.steps;
    const other = (summary: string) => region(show({ ...FULL, steps: [{ ...code, with: { ...code?.with, summary } }] } as unknown as Workflow), 'Các bước');
    expect(other('off')).toContain('(summary: off)');
    expect(other('moi')).toContain('"summary": "moi"');
    expect(region(show(FULL, 'ja'), 'ステップ')).toContain('（summary: session）');
  });

  it('trường vắng: workspace và budget nói rõ mặc định; không có tham số, policy thì không có mục trống', () => {
    const root = show({ schema: WORKFLOW_SCHEMA, id: 'gon', title: 'Gọn', steps: FULL.steps.slice(1, 2) });
    expect(region(root, 'Cấu hình chung')).toContain('Không khai: dùng worktree riêng nếu có bước profile workspace-write');
    expect(region(root, 'Cấu hình chung')).toContain('Không khai: theo mặc định của app');
    expect(root.textContent).not.toMatch(/Policy bổ sung|Thời gian chờ|Lặp:/);
    expect(root.querySelector('section[aria-label="Tham số"]')).toBeNull();
  });

  it('trường mà màn chưa biết (app cũ, contracts mới) vẫn hiện nguyên dạng ở đúng chỗ của nó', () => {
    const [plan, ...others] = FULL.steps;
    const root = show({ ...FULL, truong_moi: 'giá trị lạ 1', budget: { tokens: 9, usd: 5150 }, steps: [{ ...plan, sandbox: 'giá trị lạ 2' }, ...others] } as unknown as Workflow);
    expect(region(root, 'Cấu hình chung')).toMatch(/"usd": 5150[\s\S]*"truong_moi": "giá trị lạ 1"/);
    expect(region(root, 'Các bước')).toContain('"sandbox": "giá trị lạ 2"');
  });

  it('ký tự ẩn trong tham số mặc định và hướng dẫn cũng hiện thành ⟨U+XXXX⟩', () => {
    const root = show({ ...FULL, params: { p: { type: 'string', default: 'an\u202etoàn' } }, input: { help: 'xem\u200bkỹ' } });
    expect([...root.querySelectorAll('.sh-hidden')].map((m) => m.textContent)).toEqual(['⟨U+200B⟩', '⟨U+202E⟩']);
  });
});
