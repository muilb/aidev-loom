// Dữ liệu giả của hộp thoại Session mới (F02 §6) trên engine giả. Engine thật: luồng B (T-02-02 `workflow.*`),
// luồng A (`session.create`). `session.create` validate bằng đúng `validateSessionInput` như engine (AC-02-08).
import {
  ApiFailure,
  DEFAULT_CHAT_BUDGET,
  APP_BUDGET_CAP,
  apiError,
  defaultSessionTitle,
  evalWhen,
  parseWhen,
  validateSessionInput,
  type SessionDetail,
  type WorkflowPreview,
  type WorkflowSummary,
} from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';
import { FIX_TICKET_WORKFLOW } from '@aidev/contracts/testing';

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
  overridden: false,
  effective: true,
};

export interface FakeNewSessionOptions {
  workflows?: WorkflowSummary[];
  /** Vai trò không resolve được (Xem trước, F02 R6) → `selected: null`. */
  unresolvedRoles?: string[];
  /** Bước của Xem trước theo workflow (vắng → `stepCount` bước không điều kiện); `when` tính trên `{params}` (R6). */
  steps?: Partial<Record<string, { id: string; when?: string }[]>>;
  /** Budget workflow khai trong Xem trước (R6b); vắng → mặc định chat. */
  budget?: WorkflowPreview['budget'];
  /** Trần budget của Xem trước (R6b); vắng → trần app. */
  budgetCap?: WorkflowPreview['budgetCap'];
  /** Jev của project (R6); vắng → `off`. */
  decisions?: WorkflowPreview['decisions'];
}

export interface FakeNewSessionStore {
  readonly created: SessionDetail[];
  handlers: Pick<FakeHandlers, 'workflow.list' | 'workflow.preview' | 'session.create'>;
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

/** Xem trước giả: bước có `when` tính trên `{params}` (R6), vai trò `assistant` (có thể không resolve), budget, Jev. */
function fakePreview(wf: WorkflowSummary, params: Record<string, unknown>, opts: FakeNewSessionOptions): WorkflowPreview {
  const role = 'assistant';
  const decl: { id: string; when?: string }[] = opts.steps?.[wf.id] ?? Array.from({ length: wf.stepCount }, (_, i) => ({ id: i === 0 ? 'chat' : `step-${i + 1}` }));
  const skipped = (when: string | undefined): boolean => {
    const expr = when === undefined ? null : parseWhen(when);
    return expr !== null && !evalWhen(expr, { params });
  };
  return {
    steps: decl.map((s) => ({ id: s.id, uses: 'agent', skipped: skipped(s.when), auto: true, when: s.when ?? null, onFail: 'stop' })),
    agents: [
      opts.unresolvedRoles?.includes(role)
        ? { role, base: 'assistant', selected: null, skipped: [{ ref: { provider: 'claude', model: 'sonnet' }, reason: 'not_logged_in' }], remaining: [] }
        : { role, base: 'assistant', selected: { provider: 'claude', model: 'claude-sonnet-5-5' }, skipped: [], remaining: [] },
    ],
    budget: opts.budget ?? { ...DEFAULT_CHAT_BUDGET },
    budgetCap: opts.budgetCap ?? { ...APP_BUDGET_CAP },
    isolationLevel: 'A',
    decisions: opts.decisions ?? 'off',
    base: null,
    warnings: [],
    teamRestrictions: null,
  };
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
      'workflow.preview': ({ id, params }) => fakePreview(find(id), params ?? {}, opts),
      'session.create': (input) => {
        const wf = find(input.workflowId);
        const v = validateSessionInput(wf, { request: input.request ?? null, params: input.params });
        if (!v.ok) throw new ApiFailure(apiError(v.code, 'fake: session input', { fieldErrors: v.fieldErrors }));
        const now = Date.now();
        const session: SessionDetail = {
          id: fakeId(created.length + 1),
          seq: created.length + 1,
          title: input.title ?? defaultSessionTitle(wf, v.value.request, v.value.params),
          projectId: input.projectId ?? null,
          parentId: null,
          workflow: { id: wf.id, title: wf.title, source: wf.source, hash: HASH },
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
