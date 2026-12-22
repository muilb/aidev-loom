// Engine giả của màn Workflows (F05 R1; T-05-04): `workflow.list` gộp built-in < user < project như catalog thật
// (T-05-02): trùng `id` → cả hai dòng `overridden`, dòng bị che `effective: false`; `includeShadowed` vắng thì chỉ trả
// dòng có hiệu lực (hộp thoại Session mới, F02). `workflow.preview` (R5; T-05-05) trả bước của đúng dòng `source`, vắng thì
// của dòng có hiệu lực; bước tự chèn viết sẵn trong dữ liệu (hàm chèn thật ở kernel, UI không import). Project trong
// `failing` → lỗi đọc, như engine không đọc được commit cấu hình.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type WorkflowSkipped, type WorkflowSummary } from '@aidev/contracts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, fakePreview, type FakeStep } from '../../dialogs/new-session/fake.ts';
import { FAKE_PROJECT_IDS } from '../projects/fake.ts';
import { SOURCE_ORDER, workflowKey } from './model.ts';

export interface FakeWorkflowsOptions {
  builtIn?: WorkflowSummary[];
  user?: WorkflowSummary[];
  /** Workflow `.aidev/workflows/` theo project; vắng = project không có workflow riêng. */
  project?: (projectId: string) => WorkflowSummary[];
  failing?: ReadonlySet<string>;
  /** File bị bỏ qua theo project (02 §3.9b); như engine: chỉ trả khi `includeShadowed`, không có thì `[]`. */
  skipped?: (projectId: string) => WorkflowSkipped[];
  /** Bước của Xem trước theo `workflowKey` (`<nguồn>:<id>`), thêm vào / đè `FAKE_STEPS`. */
  steps?: Partial<Record<string, FakeStep[]>>;
}

/** Built-in `implement` như `workflows/implement.yaml` (7 bước khai báo). */
export const FAKE_BUILT_IN_IMPLEMENT: WorkflowSummary = {
  ...FAKE_IMPLEMENT_WORKFLOW,
  description: 'Lập plan, sửa code, kiểm tra, chờ duyệt, tạo PR',
  stepCount: 7,
  params: { approvePlan: { type: 'boolean', default: false, label: 'Duyệt plan trước khi code' } },
};

/** Bản nhóm của `implement` (project ghi đè built-in) — để màn có cặp "ghi đè" khi chạy `vite dev`. */
export const FAKE_TEAM_IMPLEMENT: WorkflowSummary = { ...FAKE_IMPLEMENT_WORKFLOW, source: 'project', title: 'Thực hiện (bản nhóm)', description: 'code → commit → lint → test → approve → pr', stepCount: 6 };

/** Bước theo dòng; số bước không `auto` bằng `stepCount`. Bước `policy` tự chèn đứng ngay trước `pr` (02 §3.8 quy tắc 6). */
export const FAKE_STEPS: Readonly<Record<string, FakeStep[]>> = {
  'built-in:implement': [
    { id: 'plan' },
    { id: 'approve-plan', uses: 'approval', when: 'params.approvePlan' },
    { id: 'code' },
    { id: 'commit', uses: 'git.commit' },
    { id: 'test', uses: 'check', onFail: { goto: 'code', maxAttempts: 3, feedback: 'findings' } },
    { id: 'approve', uses: 'approval' },
    { id: 'policy', uses: 'policy', auto: true },
    { id: 'pr', uses: 'git.pr' },
  ],
  'project:implement': [
    { id: 'code' },
    { id: 'commit', uses: 'git.commit' },
    { id: 'lint', uses: 'check', onFail: 'continue' },
    { id: 'test', uses: 'check', onFail: { goto: 'code', maxAttempts: 5, feedback: 'findings' } },
    { id: 'approve', uses: 'approval' },
    { id: 'policy', uses: 'policy', auto: true },
    { id: 'pr', uses: 'git.pr' },
  ],
  'project:fix-ticket': [{ id: 'main' }],
};

/** Gộp các lớp theo thứ tự nạp, tính `overridden` / `effective` (02 §3.9, AC-05-08). */
export function mergeFakeLayers(rows: readonly WorkflowSummary[]): WorkflowSummary[] {
  const rank = (w: WorkflowSummary) => SOURCE_ORDER.indexOf(w.source);
  return rows.map((w) => {
    const same = rows.filter((o) => o.id === w.id);
    return { ...w, overridden: same.length > 1, effective: same.every((o) => rank(o) <= rank(w)) };
  });
}

export function createFakeWorkflows(opts: FakeWorkflowsOptions = {}) {
  const builtIn = opts.builtIn ?? [FAKE_CHAT_WORKFLOW, FAKE_BUILT_IN_IMPLEMENT];
  const rowsOf = (projectId: string | undefined) => {
    if (projectId !== undefined && opts.failing?.has(projectId)) throw new ApiFailure(apiError('internal', `fake: không đọc được .aidev/ của ${projectId}`));
    return mergeFakeLayers([...builtIn, ...(opts.user ?? []), ...(projectId === undefined ? [] : (opts.project?.(projectId) ?? []))]);
  };
  return {
    handlers: {
      'workflow.list': (input: ApiParsedInput<'workflow.list'>): ApiOutput<'workflow.list'> => {
        const items = rowsOf(input.projectId);
        if (!input.includeShadowed) return { items: items.filter((w) => w.effective) };
        return { items, skipped: input.projectId === undefined ? [] : (opts.skipped?.(input.projectId) ?? []) };
      },
      'workflow.preview': (input: ApiParsedInput<'workflow.preview'>): ApiOutput<'workflow.preview'> => {
        const row = rowsOf(input.projectId).find((w) => w.id === input.id && (input.source === undefined ? w.effective : w.source === input.source));
        if (!row) throw new ApiFailure(apiError('not_found', `fake: workflow ${input.source ?? ''}:${input.id}`, { reason: 'workflow_not_found' }));
        const steps = opts.steps?.[workflowKey(row)] ?? FAKE_STEPS[workflowKey(row)];
        return fakePreview(row, input, steps ? { steps: { [row.id]: steps } } : {});
      },
    },
  };
}

/** Đủ bốn lý do bỏ qua; `message` như engine viết. */
export const FAKE_SKIPPED: WorkflowSkipped[] = [
  { file: '.aidev/workflows/ban-sao.yaml', reason: 'duplicate_id', message: 'trùng id fix-ticket' },
  { file: '.aidev/workflows/kiem-tra-truoc-khi-phat-hanh-ban-chinh-thuc-cho-khach-hang.yaml', reason: 'invalid', message: 'steps.0.with.prompt: Invalid input: expected string, received undefined' },
  { file: '.aidev/workflows/release-v2.yaml', reason: 'unsupported_major', major: 2, message: 'Cần aidev hỗ trợ workflow@2' },
  { file: '.aidev/workflows/tat-ca.yaml', reason: 'too_large', message: 'File lớn hơn 64 KB' },
];

/** Dữ liệu cho `vite dev`: mọi project có `fix-ticket` và bản nhóm của `implement`; `web-shop` có thêm file bị bỏ qua. */
export const devFakeWorkflows = () =>
  createFakeWorkflows({ project: () => [FAKE_FIX_TICKET_WORKFLOW, FAKE_TEAM_IMPLEMENT], skipped: (id) => (id === FAKE_PROJECT_IDS.webShop ? FAKE_SKIPPED : []) });
