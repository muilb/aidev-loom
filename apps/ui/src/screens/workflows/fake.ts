// Engine giả của màn Workflows (F05 R1; T-05-04): `workflow.list` gộp built-in < user < project như catalog thật
// (T-05-02): trùng `id` → cả hai dòng `overridden`, dòng bị che `effective: false`; `includeShadowed` vắng thì chỉ trả
// dòng có hiệu lực (hộp thoại Session mới, F02). `workflow.preview` (R5; T-05-05) trả bước của đúng dòng `source`, vắng thì
// của dòng có hiệu lực; bước tự chèn viết sẵn trong dữ liệu (hàm chèn thật ở kernel, UI không import). Project trong
// `failing` → lỗi đọc, như engine không đọc được commit cấu hình. Workflow của người dùng (T-05-28) sửa được: `fake-mine.ts`.
import { ApiFailure, apiError, workflowDraftHashInput, workflowJsonSchemas, type ApiOutput, type ApiParsedInput, type WorkflowKitState, type WorkflowSkipped, type WorkflowSummary } from '@aidev/contracts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW, fakePreview, type FakeStep } from '../../dialogs/new-session/fake.ts';
import { FAKE_REVIEW_PR_WORKFLOW } from '../../dialogs/new-session/from-pr/fake.ts';
import { FAKE_PROJECT_IDS } from '../projects/fake.ts';
import { fakeDryRun } from './dry-run/fake.ts';
import { createFakeExport } from './fake-export.ts';
import { createFakeKits, type FakeKit } from './fake-kit.ts';
import { createFakeKitStates } from './fake-kit-state.ts';
import { fakeHash } from './fake-hash.ts';
import { createFakeMine, yamlOf, type FakeMine } from './fake-mine.ts';
import { fakeValidate } from './fake-validate.ts';
import { SOURCE_ORDER, workflowKey } from './model.ts';

export interface FakeWorkflowsOptions {
  builtIn?: WorkflowSummary[];
  user?: WorkflowSummary[];
  /** Workflow của người dùng viết sẵn chữ gốc. */
  mine?: FakeMine[];
  /** File prompt có trên đĩa mà chưa workflow nào dùng; null = không đọc được đủ. */
  files?: Record<string, string | null>;
  /** Kit theo đường dẫn thư mục; thư mục khác = không đọc được. */
  kits?: Record<string, FakeKit>;
  /** Kit đi qua AI đã làm dở. */
  kitStates?: WorkflowKitState[];
  /** File hỏng của người dùng. */
  userSkipped?: WorkflowSkipped[];
  /** Workflow `.aidev/workflows/` theo project; vắng = project không có workflow riêng. */
  project?: (projectId: string) => WorkflowSummary[];
  failing?: ReadonlySet<string>;
  /** File bị bỏ qua theo project (02 §3.9b); như engine: chỉ trả khi `includeShadowed`, không có thì `[]`. */
  skipped?: (projectId: string) => WorkflowSkipped[];
  /** Bước của Xem trước theo `workflowKey` (`<nguồn>:<id>`), thêm vào / đè `FAKE_STEPS`. */
  steps?: Partial<Record<string, FakeStep[]>>;
  /** Tên check của project cho `workflow.validate`; null = không có `checks.yaml`. Vắng = mọi project có `lint`, `unit`. */
  checks?: (projectId: string) => readonly string[] | null | undefined;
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
  'built-in:chat': [{ id: 'chat' }],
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

/** Bước để dựng chữ gốc và Xem trước của một dòng. */
const stepsFor = (w: WorkflowSummary, steps: FakeWorkflowsOptions['steps']): FakeStep[] =>
  steps?.[workflowKey(w)] ?? FAKE_STEPS[workflowKey(w)] ?? Array.from({ length: w.stepCount }, (_, i) => ({ id: i === 0 ? 'main' : `step-${i + 1}` }));

export function createFakeWorkflows(opts: FakeWorkflowsOptions = {}) {
  const builtIn = opts.builtIn ?? [FAKE_CHAT_WORKFLOW, FAKE_BUILT_IN_IMPLEMENT];
  const userSkipped = opts.userSkipped ?? [];
  const mine = createFakeMine({
    rows: (opts.user ?? []).map((row) => ({ row, steps: stepsFor(row, opts.steps) })),
    texts: opts.mine ?? [],
    broken: userSkipped.map((s) => s.file.replace(/^workflows\//, '')),
    files: opts.files,
  });
  const rowsOf = (projectId: string | undefined) => {
    if (projectId !== undefined && opts.failing?.has(projectId)) throw new ApiFailure(apiError('internal', `fake: không đọc được .aidev/ của ${projectId}`));
    return mergeFakeLayers([...builtIn, ...mine.rows(), ...(projectId === undefined ? [] : (opts.project?.(projectId) ?? []))]);
  };
  const notFound = (source: string | undefined, id: string) => new ApiFailure(apiError('not_found', `fake: workflow ${source ?? ''}:${id}`, { reason: 'workflow_not_found' }));
  const onlyMine = (source: string | undefined) => {
    if (source !== 'user') throw new ApiFailure(apiError('unsupported', 'fake: chỉ có xác nhận workflow của người dùng', { reason: 'fake_not_implemented' }));
  };
  const rules = { checks: opts.checks ?? (() => ['lint', 'unit']), hasPrompt: (path: string) => typeof mine.files.text(path) === 'string' };
  const source = ({ id, source: from, projectId }: ApiParsedInput<'workflow.source'>): ApiOutput<'workflow.source'> => {
    if (from === 'user') return mine.source(id);
    const row = rowsOf(projectId).find((w) => w.id === id && w.source === from);
    if (!row) throw notFound(from, id);
    const text = yamlOf(row, stepsFor(row, opts.steps));
    return { yaml: text.yaml, prompts: [...text.prompts], hash: fakeHash(workflowDraftHashInput(text)) };
  };
  const exporting = createFakeExport(source);
  return {
    mine,
    folders: exporting.folders,
    handlers: {
      ...createFakeKits(opts.kits ?? {}, mine),
      ...createFakeKitStates(opts.kitStates).handlers,
      'workflow.list': (input: ApiParsedInput<'workflow.list'>): ApiOutput<'workflow.list'> => {
        const items = rowsOf(input.projectId);
        if (!input.includeShadowed) return { items: items.filter((w) => w.effective) };
        return { items, skipped: [...userSkipped, ...(input.projectId === undefined ? [] : (opts.skipped?.(input.projectId) ?? []))] };
      },
      'workflow.preview': (input: ApiParsedInput<'workflow.preview'>): ApiOutput<'workflow.preview'> => {
        const row = rowsOf(input.projectId).find((w) => w.id === input.id && (input.source === undefined ? w.effective : w.source === input.source));
        if (!row) throw notFound(input.source, input.id);
        const steps = opts.steps?.[workflowKey(row)] ?? FAKE_STEPS[workflowKey(row)] ?? (row.source === 'user' ? mine.steps(row.id) : undefined);
        const untrusted = row.source === 'user' && mine.trustInfo(row.id).state !== 'trusted';
        return fakePreview(row, input, { untrusted: () => untrusted, ...(steps ? { steps: { [row.id]: steps } } : {}) });
      },
      'workflow.source': source,
      'workflow.promptFile': mine.files.promptFile,
      'workflow.export': exporting.export,
      'workflow.schema': (): ApiOutput<'workflow.schema'> => workflowJsonSchemas(),
      'workflow.validate': (input: ApiParsedInput<'workflow.validate'>): ApiOutput<'workflow.validate'> => fakeValidate(input, rules),
      'workflow.dryRun': (input: ApiParsedInput<'workflow.dryRun'>): ApiOutput<'workflow.dryRun'> => fakeDryRun(input, rules),
      'workflow.save': mine.save,
      'workflow.delete': mine.remove,
      'workflow.trustInfo': (input: ApiParsedInput<'workflow.trustInfo'>): ApiOutput<'workflow.trustInfo'> => {
        onlyMine(input.source);
        return mine.trustInfo(input.id, input.projectId);
      },
      'workflow.trust': (input: ApiParsedInput<'workflow.trust'>): ApiOutput<'workflow.trust'> => {
        onlyMine(input.source);
        mine.trust(input.id);
        return { ok: true };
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

/** Có tham số, bước `decide` và vòng quay lại, để xem khung chạy thử. */
const DEV_DECIDE = `schema: aidev/workflow@1
id: phan-loai-yeu-cau
title: Phân loại yêu cầu rồi làm
params:
  nhanh: {"type":"boolean","default":false,"label":"Bỏ qua bước duyệt"}
steps:
  - id: loai
    uses: decide
    with: { state: x, question: { type: choice, instructions: Loại gì?, options: { docs: tài liệu, code: mã nguồn } }, on_uncertain: human }
  - id: viet
    uses: agent
    when: steps.loai.output.label == docs
    with: { role: implementer, profile: workspace-write, prompt: Viết tài liệu }
  - id: sua
    uses: agent
    when: steps.loai.output.label == code
    with: { role: implementer, profile: workspace-write, prompt: Sửa code }
  - id: test
    uses: check
    with: { checks: [unit] }
    on_fail: { goto: loai, max_attempts: 5, feedback: findings }
  - id: duyet
    uses: approval
    when: not params.nhanh
    with: { title: Duyệt, show: [diff] }
`;

/** Bản của tôi thay `implement` có sẵn, và một bản vừa bị sửa ngoài app. */
const DEV_MINE: FakeMine[] = [
  yamlOf({ ...FAKE_BUILT_IN_IMPLEMENT, title: 'Thực hiện, thêm bước lint' }, [...(FAKE_STEPS['built-in:implement'] ?? []).slice(0, 4), { id: 'lint', uses: 'check' }, { id: 'pr', uses: 'git.pr' }]),
  { ...yamlOf({ ...FAKE_CHAT_WORKFLOW, id: 'soat-tai-lieu', title: 'Soát tài liệu', description: 'Tìm chỗ tài liệu lệch với code' }, [{ id: 'soat' }]), trusted: false },
  { yaml: DEV_DECIDE, prompts: [] },
];

/** Gõ `D:/kit` ở hộp Nhập kit: dòng tốt, dòng thiếu vai trò, dòng lỗi, dòng trùng workflow có sẵn. */
const DEV_KIT: FakeKit = {
  items: [
    { path: 'soat-api.yaml', id: 'soat-api', issues: [], needs: [], more: 0, clashes: [] },
    { path: 'nhom/ra-ban.yaml', id: 'ra-ban', issues: [], needs: [{ severity: 'error', code: 'role_undeclared', path: ['steps', 0, 'with', 'role'], line: 7, column: 13, message: 'vai trò chưa khai báo' }], more: 0, clashes: [] },
    { path: 'nhom/sua-loi.yaml', id: 'sua-loi', issues: [{ severity: 'error', code: 'goto_not_before', path: ['steps', 1, 'on_fail', 'goto'], line: 14, column: 9, message: 'goto sai' }], needs: [], more: 0, clashes: [] },
    { path: 'implement.yaml', id: 'implement', issues: [], needs: [], more: 0, clashes: ['built_in'] },
  ],
  texts: Object.fromEntries(['soat-api', 'nhom/ra-ban', 'implement'].map((path) => [path, path.replace(/^.*\//, '')]).map(([path = '', id = '']) => [`${path}.yaml`, yamlOf({ ...FAKE_CHAT_WORKFLOW, id, title: `Workflow ${id}` }, [{ id: 'soat' }])])),
};

/** Dữ liệu cho `vite dev`: mọi project có `fix-ticket` và bản nhóm của `implement`; `web-shop` có thêm file bị bỏ qua. */
export const devFakeWorkflows = () =>
  createFakeWorkflows({
    builtIn: [FAKE_CHAT_WORKFLOW, FAKE_BUILT_IN_IMPLEMENT, FAKE_REVIEW_PR_WORKFLOW],
    mine: DEV_MINE,
    kits: { 'D:/kit': DEV_KIT },
    userSkipped: [{ source: 'user', file: 'workflows/thu.yaml', reason: 'invalid', message: 'YAML không đọc được (dòng 4)' }],
    project: () => [FAKE_FIX_TICKET_WORKFLOW, FAKE_TEAM_IMPLEMENT],
    skipped: (id) => (id === FAKE_PROJECT_IDS.webShop ? FAKE_SKIPPED : []),
  });
