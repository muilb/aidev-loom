// Engine giả của màn Workflows (F05 R1; T-05-04): `workflow.list` gộp built-in < user < project như catalog thật
// (T-05-02): trùng `id` → cả hai dòng `overridden`, dòng bị che `effective: false`; `includeShadowed` vắng thì chỉ trả
// dòng có hiệu lực (hộp thoại Session mới, F02). Project trong `failing` → lỗi đọc, như engine không đọc được commit cấu hình.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type WorkflowSummary } from '@aidev/contracts';
import { FAKE_CHAT_WORKFLOW, FAKE_FIX_TICKET_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW } from '../../dialogs/new-session/fake.ts';
import { SOURCE_ORDER } from './model.ts';

export interface FakeWorkflowsOptions {
  builtIn?: WorkflowSummary[];
  user?: WorkflowSummary[];
  /** Workflow `.aidev/workflows/` theo project; vắng = project không có workflow riêng. */
  project?: (projectId: string) => WorkflowSummary[];
  failing?: ReadonlySet<string>;
}

/** Bản nhóm của `implement` (project ghi đè built-in) — để màn có cặp "ghi đè" khi chạy `vite dev`. */
export const FAKE_TEAM_IMPLEMENT: WorkflowSummary = { ...FAKE_IMPLEMENT_WORKFLOW, source: 'project', title: 'Thực hiện (bản nhóm)', stepCount: 6 };

/** Gộp các lớp theo thứ tự nạp, tính `overridden` / `effective` (02 §3.9, AC-05-08). */
export function mergeFakeLayers(rows: readonly WorkflowSummary[]): WorkflowSummary[] {
  const rank = (w: WorkflowSummary) => SOURCE_ORDER.indexOf(w.source);
  return rows.map((w) => {
    const same = rows.filter((o) => o.id === w.id);
    return { ...w, overridden: same.length > 1, effective: same.every((o) => rank(o) <= rank(w)) };
  });
}

export function createFakeWorkflows(opts: FakeWorkflowsOptions = {}) {
  const builtIn = opts.builtIn ?? [FAKE_CHAT_WORKFLOW, FAKE_IMPLEMENT_WORKFLOW];
  return {
    handlers: {
      'workflow.list': (input: ApiParsedInput<'workflow.list'>): ApiOutput<'workflow.list'> => {
        const { projectId } = input;
        if (projectId !== undefined && opts.failing?.has(projectId)) throw new ApiFailure(apiError('internal', `fake: không đọc được .aidev/ của ${projectId}`));
        const project = projectId === undefined ? [] : (opts.project?.(projectId) ?? []);
        const items = mergeFakeLayers([...builtIn, ...(opts.user ?? []), ...project]);
        return { items: input.includeShadowed ? items : items.filter((w) => w.effective) };
      },
    },
  };
}

/** Dữ liệu cho `vite dev`: mọi project có `fix-ticket` và bản nhóm của `implement`. */
export const devFakeWorkflows = () => createFakeWorkflows({ project: () => [FAKE_FIX_TICKET_WORKFLOW, FAKE_TEAM_IMPLEMENT] });
