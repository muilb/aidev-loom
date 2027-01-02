// Dữ liệu giả của hộp thoại Session mới (F02 §6) trên engine giả. Engine thật: luồng B (T-02-02 `workflow.*`),
// luồng A (`session.create`). `session.create` validate bằng đúng `validateSessionInput` như engine (AC-02-08).
import {
  ApiFailure,
  DEFAULT_CHAT_BUDGET,
  APP_BUDGET_CAP,
  apiError,
  defaultSessionTitle,
  WORKFLOW_CHANGED,
  evalWhen,
  parseWhen,
  reviewerKey,
  validateSessionInput,
  type AgentResolution,
  type PreviewBase,
  type PreviewOnFail,
  type SessionBase,
  type SessionDetail,
  type WorkflowPreview,
  type WorkflowSummary,
} from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';
import { FIX_TICKET_WORKFLOW } from '@aidev/contracts/testing';
import { createFakePrs, type FakePrs } from './from-pr/fake.ts';

/** Handler engine giả, cùng dạng `FakeHandler` của dev/fake-engine.ts (khai lại để không tạo vòng import). */
type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

/** Workflow built-in `chat` (F04): yêu cầu bắt buộc, không workspace, một bước agent `assistant`. */
export const FAKE_CHAT_WORKFLOW: WorkflowSummary = {
  id: 'chat',
  title: 'Chat',
  description: 'Hỏi đáp về code, chỉ đọc',
  source: 'built-in',
  stepCount: 1,
  input: { request: 'required' },
  params: {},
  workspace: 'none',
  fromPr: { block: 'no_worktree', checks: false },
  overridden: false,
  effective: true,
};

/**
 * Workflow test `fix-ticket` (AC-02-02): cùng khai báo `params` với fixture của contracts (`ticket` có pattern, đủ 5
 * kiểu tham số) để form, engine giả và test engine dùng một nguồn.
 */
export const FAKE_FIX_TICKET_WORKFLOW: WorkflowSummary = {
  id: FIX_TICKET_WORKFLOW.id,
  title: FIX_TICKET_WORKFLOW.title,
  description: 'Workflow test có tham số',
  source: 'project',
  stepCount: FIX_TICKET_WORKFLOW.steps.length,
  input: { request: 'optional' },
  params: FIX_TICKET_WORKFLOW.params ?? {},
  workspace: 'none',
  fromPr: { block: 'no_worktree', checks: false },
  overridden: false,
  effective: true,
};

/** Workflow `implement` giả (có worktree, bước ghi file, check): base, danh tính git, tin cậy (F02 R5, R7). */
export const FAKE_IMPLEMENT_WORKFLOW: WorkflowSummary = {
  id: 'implement',
  title: 'Thực hiện một thay đổi',
  description: 'plan → code → commit → test',
  fromPr: { block: 'writes_files', checks: true },
  source: 'built-in',
  stepCount: 4,
  input: { request: 'required' },
  params: {},
  workspace: 'worktree',
  overridden: false,
  effective: true,
};
export const FAKE_IMPLEMENT_STEPS = [{ id: 'plan' }, { id: 'code' }, { id: 'commit', uses: 'git.commit' }, { id: 'test', uses: 'check' }];

export const FAKE_BASE_SHA = { remote: `3f2a1c9${'0'.repeat(33)}`, local: `b7e4d02${'0'.repeat(33)}` } as const;

/** Base giả: `origin/main` fetch 2 phút trước; branch local chỉ có `main` (cũ hơn, `.aidev/` khác bản nhóm). */
export function fakeBase(base: SessionBase | undefined): PreviewBase {
  if (base?.kind !== 'local') return { kind: 'remote', ref: `origin/${base?.branch ?? 'main'}`, sha: FAKE_BASE_SHA.remote, fetchedAt: Date.now() - 125_000, stale: false, configDiffersFromTeam: false };
  if (base.branch !== 'main') throw new ApiFailure(apiError('not_found', `fake: branch ${base.branch}`, { reason: 'branch_not_found' }));
  return { kind: 'local', ref: 'main', sha: FAKE_BASE_SHA.local, fetchedAt: null, stale: false, configDiffersFromTeam: true };
}

export interface FakeNewSessionOptions {
  /** PR đang mở của project (T-10-59). */
  prs?: FakePrs;
  workflows?: WorkflowSummary[];
  /** Vai trò không resolve được (Xem trước, F02 R6) → `selected: null`. */
  unresolvedRoles?: string[];
  /** Vai trò không resolve được ở trên chỉ dùng ở bước bỏ qua được (T-06-70). */
  optionalRoles?: boolean;
  /** Bước của Xem trước theo workflow (vắng → `stepCount` bước không điều kiện); `when` tính trên `{params}` (R6). */
  steps?: Partial<Record<string, FakeStep[]>>;
  /** Budget workflow khai trong Xem trước (R6b); vắng → mặc định chat. */
  budget?: WorkflowPreview['budget'];
  /** Trần budget của Xem trước (R6b); vắng → trần app. */
  budgetCap?: WorkflowPreview['budgetCap'];
  /** Jev của project (R6); vắng → `off`. */
  decisions?: WorkflowPreview['decisions'];
  /** Base của workflow có worktree khi có project (R7); vắng → `fakeBase`. */
  base?: (base: SessionBase | undefined) => PreviewBase | null;
  warnings?: WorkflowPreview['warnings'];
  /** Lưu ý kèm chi tiết (T-06-33); vắng → không có. */
  notices?: WorkflowPreview['notices'];
  /** Ràng buộc nhóm khi có project; vắng → không mục nào. */
  teamRestrictions?: NonNullable<WorkflowPreview['teamRestrictions']>;
  /** Workflow project chưa tin cậy (F12 R2d): Xem trước `untrusted`, `session.create` có project → `trust_required`. */
  untrusted?: (wf: WorkflowSummary) => boolean;
  /** Mã nội dung hiện tại của workflow (`expectedWorkflow`); vắng → `HASH`. Đổi giữa Xem trước và tạo → `workflow_changed`. */
  hash?: (wf: WorkflowSummary) => string;
}

export interface FakeNewSessionStore {
  readonly created: SessionDetail[];
  handlers: Pick<FakeHandlers, 'pr.open' | 'pr.source' | 'workflow.list' | 'workflow.preview' | 'session.create'>;
}

const ZERO_USAGE = { tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const HASH = 'a'.repeat(64);
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function fakeId(n: number): string {
  let s = '';
  let x = n;
  for (let i = 0; i < 6; i++) {
    s = CROCKFORD[x % 32] + s;
    x = Math.floor(x / 32);
  }
  return `01JS00000000000000${'00'}${s}`;
}

export interface FakeStep {
  id: string;
  uses?: string;
  when?: string;
  /** Vắng → `stop`. */
  onFail?: PreviewOnFail;
  /** Bước tự chèn (02 §3.8 quy tắc 6). */
  auto?: boolean;
  /** Bước `review`: kết quả chọn agent của từng reviewer, theo thứ tự. */
  reviewers?: Omit<AgentResolution, 'reviewer'>[];
}

/** Xem trước giả: bước có `when` tính trên `{params}` (R6), vai trò `assistant` (có thể không resolve), budget, Jev. Dùng chung với màn Workflows. */
export function fakePreview(wf: WorkflowSummary, { params = {}, projectId, base }: Pick<ApiParsedInput<'workflow.preview'>, 'params' | 'projectId' | 'base'>, opts: FakeNewSessionOptions): WorkflowPreview {
  const worktree = wf.workspace === 'worktree' && projectId !== undefined;
  const role = 'assistant';
  const decl: FakeStep[] = opts.steps?.[wf.id] ?? (wf.id === FAKE_IMPLEMENT_WORKFLOW.id ? FAKE_IMPLEMENT_STEPS : undefined) ?? Array.from({ length: wf.stepCount }, (_, i) => ({ id: i === 0 ? 'chat' : `step-${i + 1}` }));
  const skipped = (when: string | undefined): boolean => {
    const expr = when === undefined ? null : parseWhen(when);
    return expr !== null && !evalWhen(expr, { params });
  };
  return {
    steps: decl.map((s) => ({ id: s.id, uses: s.uses ?? 'agent', skipped: skipped(s.when), auto: s.auto ?? false, when: s.when ?? null, onFail: s.onFail ?? 'stop' })),
    agents: [
      opts.unresolvedRoles?.includes(role)
        ? { role, base: 'assistant', selected: null, skipped: [{ ref: { provider: 'claude', model: 'sonnet' }, reason: 'not_logged_in' }], remaining: [], ...(opts.optionalRoles ? { optional: true as const } : {}) }
        : { role, base: 'assistant', selected: { provider: 'claude', model: 'claude-sonnet-5-5' }, skipped: [], remaining: [] },
      ...decl.flatMap((s) => (s.reviewers ?? []).map((r, i) => ({ ...r, reviewer: reviewerKey(s.id, i) }))),
    ],
    budget: opts.budget ?? { ...DEFAULT_CHAT_BUDGET },
    budgetCap: opts.budgetCap ?? { ...APP_BUDGET_CAP },
    isolationLevel: 'A',
    decisions: opts.decisions ?? 'off',
    base: worktree ? (opts.base ?? fakeBase)(base) : null,
    warnings: worktree ? (opts.warnings ?? []) : [],
    ...(opts.notices ? { notices: opts.notices } : {}),
    teamRestrictions: projectId === undefined ? null : (opts.teamRestrictions ?? {}),
    workflow: { source: wf.source, hash: opts.hash?.(wf) ?? HASH, configSha: projectId === undefined && wf.source !== 'project' ? null : FAKE_BASE_SHA[base?.kind ?? 'remote'] },
    trust: wf.source === 'built-in' ? 'not_required' : opts.untrusted?.(wf) ? 'untrusted' : 'trusted',
  };
}

/** Như cổng của engine: bản đã xem khác bản hiện tại → `workflow_changed`; workflow project chưa tin cậy → `trust_required`. */
function fakeGate(wf: WorkflowSummary, input: ApiParsedInput<'session.create'>, opts: FakeNewSessionOptions): string {
  const hash = opts.hash?.(wf) ?? HASH;
  const seen = input.expectedWorkflow;
  if (seen && (seen.hash !== hash || seen.source !== wf.source)) throw new ApiFailure(apiError('conflict', 'fake: workflow đã đổi', { reason: WORKFLOW_CHANGED }));
  if (wf.source === 'user' && opts.untrusted?.(wf)) {
    const workflow = { source: 'user' as const, id: wf.id, configSha: null, files: [{ kind: 'workflow' as const, path: `workflows/${wf.id}.yaml`, reason: 'changed' as const }] };
    throw new ApiFailure(apiError('trust_required', 'fake: workflow của người dùng chưa xác nhận', { trust: { projectId: input.projectId ?? null, added: [], changed: [], removed: [], workflow } }));
  }
  if (input.projectId !== undefined && wf.source === 'project' && opts.untrusted?.(wf)) {
    const workflow = { id: wf.id, configSha: FAKE_BASE_SHA.remote, files: [{ kind: 'workflow' as const, path: `.aidev/workflows/${wf.id}.yaml`, reason: 'new' as const }] };
    throw new ApiFailure(apiError('trust_required', 'fake: workflow chưa tin cậy', { trust: { projectId: input.projectId, added: [], changed: [], removed: [], workflow } }));
  }
  return hash;
}

export function createFakeNewSession(opts: FakeNewSessionOptions = {}): FakeNewSessionStore {
  const workflows = opts.workflows ?? [FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW];
  const created: SessionDetail[] = [];
  const find = (id: string): WorkflowSummary => {
    const wf = workflows.find((w) => w.id === id);
    if (!wf) throw new ApiFailure(apiError('not_found', `fake: workflow ${id}`));
    return wf;
  };

  return {
    created,
    handlers: {
      'workflow.list': () => ({ items: workflows }),
      'workflow.preview': (input) => fakePreview(find(input.id), input, opts),
      ...createFakePrs(opts.prs),
      'session.create': (input) => {
        const wf = find(input.workflowId);
        // Thứ tự như engine (T-05-12): so bản đã xem, tin cậy, rồi mới tới tham số.
        const hash = fakeGate(wf, input, opts);
        const v = validateSessionInput(wf, { request: input.request ?? null, params: input.params });
        if (!v.ok) throw new ApiFailure(apiError(v.code, 'fake: session input', { fieldErrors: v.fieldErrors }));
        const now = Date.now();
        const session: SessionDetail = {
          id: fakeId(created.length + 1),
          seq: created.length + 1,
          title: input.title ?? defaultSessionTitle(wf, v.value.request, v.value.params),
          projectId: input.projectId ?? null,
          parentId: null,
          workflow: { id: wf.id, title: wf.title, source: wf.source, hash },
          request: v.value.request,
          params: v.value.params,
          state: 'queued',
          stateReason: null,
          waitingFor: null,
          queueReason: null,
          resumable: false,
          currentStepId: null,
          iteration: 1,
          budget: { ...DEFAULT_CHAT_BUDGET, ...input.budget },
          usage: { ...ZERO_USAGE },
          agent: null,
          isolationLevel: 'A',
          pinned: false,
          archived: false,
          createdAt: now,
          updatedAt: now,
          endedAt: null,
        };
        created.push(session);
        return { session };
      },
    },
  };
}
