// Dữ liệu + hành động của hộp thoại Session mới, qua Engine API (TanStack Query; khoá cache `[tên API, input]`).
import { plainMessage, PR_SOURCE_CHANGED, WORKFLOW_CHANGED, type ApiError, type ApiInput, type ApiName, type ApiOutput, type BudgetInput, type ExpectedWorkflow, type FromPrInput, type Params, type Project, type SessionBase, type SessionDetail, type WorkflowPreview, type WorkflowSummary } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../engine/transport.ts';
import { useDraftState, type Draft } from './draft.ts';
import { rememberPrWorkflow } from './from-pr/model.ts';
import { loadHistory, pushHistory } from './history.ts';
import { CHAT_WORKFLOW_ID, pickWorkflow } from './model.ts';
import type { BackgroundCreate, Submitted } from './pending.ts';

export function engineQuery<N extends ApiName>(engine: EngineTransport, name: N, input: ApiInput<N>) {
  return { queryKey: [name, input] as const, queryFn: (): Promise<ApiOutput<N>> => engine.call(name, input) };
}

const projectInput = (projectId: string | null) => (projectId === null ? {} : { projectId });

/** Project, danh sách workflow, workflow đang chọn (mặc định theo project, AC-02-09). */
export function useNewSessionData(projectProp: string | null | undefined, workflowProp: string | undefined, draft: Draft) {
  const engine = useEngine();
  const settings = useQuery(engineQuery(engine, 'settings.get', {}));
  const projects = useQuery(engineQuery(engine, 'projects.list', {}));
  const [projectChoice, setProjectChoice] = useDraftState<string | null | undefined>(draft, 'project', undefined);
  const projectId = projectChoice !== undefined ? projectChoice : projectProp !== undefined ? projectProp : (settings.data?.ui.selectedProjectId ?? null);
  const projectItems = projects.data?.items.map((i) => i.project) ?? [];
  const project = projectItems.find((p) => p.id === projectId) ?? null;

  // `.aidev/` và lần fetch đổi ngoài app → mở hộp thoại là đọc lại. Đọc workflow của project lỗi (git, chưa có commit cấu hình) → đọc
  // lại không kèm project để vẫn chọn được built-in, nhất là chat (AC-05-19); lý do hiện ở danh sách.
  const own = useQuery({ ...engineQuery(engine, 'workflow.list', projectInput(projectId)), staleTime: 0 });
  const failed = projectId !== null && own.isError;
  const builtIn = useQuery({ ...engineQuery(engine, 'workflow.list', {}), enabled: failed });
  const workflowsQ = failed ? builtIn : own;
  const workflows = workflowsQ.data?.items ?? [];
  const [workflowChoice, setWorkflowChoice] = useDraftState<string | undefined>(draft, 'workflow', workflowProp);
  // Workflow điền sẵn không có trong danh sách (đã xoá, project khác): không lặng lẽ thay bằng workflow khác.
  const missingWorkflow = workflowProp !== undefined && workflowChoice === workflowProp && workflowsQ.data !== undefined && !workflows.some((w) => w.id === workflowProp) ? workflowProp : undefined;
  const workflow = missingWorkflow !== undefined ? undefined : pickWorkflow(workflows, workflowChoice, settings.data?.ui.lastWorkflow[projectId ?? 'none']);

  return {
    settings,
    projectId,
    project,
    projectItems,
    setProjectId: (id: string | null) => setProjectChoice(id),
    workflowsQ,
    projectWorkflowsError: failed ? toApiError(own.error).code : undefined,
    workflows,
    workflow,
    missingWorkflow,
    setWorkflowId: (id: string | undefined) => setWorkflowChoice(id),
    loading: workflowsQ.isPending || settings.isPending,
  };
}

/**
 * Sức khoẻ và tin cậy của project đang chọn, đọc lại mỗi lần mở hộp thoại (engine đọc lại danh tính git và `requires`);
 * chưa có / đọc lỗi → bản trong `projects.list`.
 */
export function useProjectState(project: Project | null): Pick<Project, 'health' | 'trust'> | null {
  const engine = useEngine();
  const q = useQuery({ ...engineQuery(engine, 'projects.health', projectInput(project?.id ?? null)), enabled: project !== null, staleTime: 0 });
  if (project === null) return null;
  return q.data?.items.find((i) => i.projectId === project.id) ?? project;
}

/** Quay lại cửa sổ (vừa sửa `git config`, commit, push ở terminal) → đọc lại lý do chặn, base, cảnh báo (R7) và danh sách workflow. */
export function useRefreshOnFocus() {
  const qc = useQueryClient();
  useEffect(() => {
    const run = () => {
      for (const key of ['projects.health', 'workflow.preview', 'workflow.list']) void qc.invalidateQueries({ queryKey: [key] });
    };
    window.addEventListener('focus', run);
    return () => window.removeEventListener('focus', run);
  }, [qc]);
}

/**
 * Xem trước (R6) theo tham số đang nhập: bước có `when` sai bị gạch (R6). Tham số chưa hợp lệ → dùng bộ hợp lệ gần
 * nhất của workflow này. Đổi tham số giữ dữ liệu cũ trên màn hình tới khi có bản mới (không nháy "đang tải", không chặn
 * nút Bắt đầu); đổi workflow thì không giữ.
 *
 * Hỏi `quick` trước: danh sách model còn đang đọc (tới 15 giây) thì engine trả ngay bước, budget, ràng buộc, còn `agentsPending`;
 * lúc đó mới hỏi bản đủ để điền phần Agent (T-12-74).
 */
export function usePreview(workflow: WorkflowSummary | undefined, projectId: string | null, params: Params | undefined, base: SessionBase | undefined, fromPr: boolean) {
  const engine = useEngine();
  const lastValid = useRef<{ id: string; params: Params } | null>(null);
  if (workflow && params) lastValid.current = { id: workflow.id, params };
  const used = workflow && lastValid.current?.id === workflow.id ? lastValid.current.params : {};
  const id = workflow?.id ?? CHAT_WORKFLOW_ID;
  const input = { id, ...projectInput(projectId), params: used, ...(base === undefined ? {} : { base }), ...(fromPr && { fromPr: true as const }) };
  // Base, lần fetch và `.aidev/` chưa commit đổi ngoài app → mở lại hộp thoại là đọc lại (`staleTime: 0`).
  const keep = {
    staleTime: 0,
    placeholderData: (prev: WorkflowPreview | undefined, prevQuery: { queryKey: readonly unknown[] } | undefined) => {
      const key = prevQuery?.queryKey[1] as { id?: string; projectId?: string; fromPr?: true } | undefined;
      return key?.id === id && (key.projectId ?? null) === projectId && (key.fromPr ?? false) === fromPr ? prev : undefined;
    },
  };
  const quick = useQuery({ ...engineQuery(engine, 'workflow.preview', { ...input, quick: true }), ...keep, enabled: workflow !== undefined });
  const waiting = quick.data?.agentsPending === true;
  const full = useQuery({ ...engineQuery(engine, 'workflow.preview', input), ...keep, enabled: workflow !== undefined && waiting });
  return {
    data: withAgents(quick.data, waiting ? full.data : undefined, !quick.isFetching && !full.isFetching && !full.isPlaceholderData),
    isPending: quick.isPending,
    isError: quick.isError || (waiting && full.isError),
    error: quick.error ?? (waiting ? full.error : null),
    isPlaceholderData: quick.isPlaceholderData,
    isFetching: quick.isFetching || full.isFetching,
  };
}

/**
 * Bản nhanh cộng phần theo agent của bản đủ. Hai bản khác workflow hay khác commit thì không trộn: `settled` (cả hai đã đọc xong) nghĩa là
 * workflow vừa đổi giữa hai lần hỏi, bản đủ đọc sau nên lấy cả bản đó; chưa xong thì chờ.
 */
function withAgents(quick: WorkflowPreview | undefined, full: WorkflowPreview | undefined, settled: boolean): WorkflowPreview | undefined {
  if (!quick?.agentsPending || !full) return quick;
  if (full.workflow?.hash !== quick.workflow?.hash || full.workflow?.configSha !== quick.workflow?.configSha) return settled ? full : quick;
  const { agentsPending: _, ...rest } = quick;
  return { ...rest, agents: full.agents, ...(full.requestRoles ? { requestRoles: full.requestRoles } : {}), ...(full.notices ? { notices: full.notices } : {}) };
}

export interface CreateArgs extends Submitted {
  /** Budget đã sửa trong Xem trước (R6b); vắng = mặc định của workflow. */
  budget?: BudgetInput | undefined;
  /** Base local đã chọn (R7); vắng = `origin/<branch base>`. */
  base?: SessionBase | undefined;
  /** PR và đúng bản đã xem (F10 R17); khi đó không có `base`. */
  fromPr?: FromPrInput | undefined;
  /** Bản Xem trước đã đọc (`preview.workflow`, AC-05-18); vắng (engine chưa điền) → bản `workflow.get` trả lúc bấm. */
  expected?: ExpectedWorkflow | undefined;
}

/** `expectedWorkflow` gửi ở mọi lần tạo (plan F05 §11.5): bản đã xem trước, không có thì bản có hiệu lực lúc bấm. */
async function expectedOf(engine: EngineTransport, a: CreateArgs): Promise<ExpectedWorkflow> {
  if (a.expected) return { source: a.expected.source, hash: a.expected.hash };
  const { source, hash } = await engine.call('workflow.get', { id: a.workflow.id, ...projectInput(a.projectId) });
  return { source, hash };
}

/** Nhớ workflow theo project cho lần mở sau (AC-02-09). Lỗi thì bỏ qua: session đã tạo, lần sau chỉ mất mặc định. */
async function rememberWorkflow(engine: EngineTransport, qc: QueryClient, projectId: string | null, workflowId: string): Promise<void> {
  try {
    // Đọc lại: cửa sổ khác có thể vừa ghi mục của project khác (F16 §4.9), bản trong cache của cửa sổ này là bản cũ.
    const saved = (await engine.call('settings.get', {})).ui.lastWorkflow;
    await engine.call('settings.update', { ui: { lastWorkflow: { ...saved, [projectId ?? 'none']: workflowId } } });
    await qc.invalidateQueries({ queryKey: ['settings.get'] });
  } catch {
    // Không chặn.
  }
}

export interface UseCreateSessionOptions {
  onDone(s: SessionDetail, args: CreateArgs): void;
  /** Chạy nền (`pending.ts`): form có thể đã bị gỡ khi engine trả lời, nên kết quả đi qua callback, không qua state của form. */
  background?: BackgroundCreate | undefined;
  /** Lỗi của lần tạo trước (hộp thoại mở lại sau khi tạo nền lỗi). */
  initialError?: ApiError | undefined;
}

/**
 * `session.create`; xong thì gọi `onDone` ngay, việc nhớ workflow (AC-02-09) chạy sau. Lỗi → `error` (ApiError).
 * Mỗi form tạo nhiều nhất một session: gọi `create` lần nữa thì bỏ qua, trừ khi lần trước lỗi.
 */
export function useCreateSession({ onDone, background, initialError }: UseCreateSessionOptions) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [error, setError] = useState<ApiError | null>(initialError ?? null);
  // `mutation.isPending` chỉ đổi ở lần vẽ sau, nên không chặn được lần bấm thứ hai trong cùng khung hình (T-02-14).
  const sent = useRef(false);
  const mutation = useMutation({
    mutationFn: async (a: CreateArgs) => {
      const { session } = await engine.call('session.create', {
        workflowId: a.workflow.id,
        ...projectInput(a.projectId),
        ...(a.request === null ? {} : { request: plainMessage(a.request) }),
        params: a.params,
        ...(!a.attachments?.length ? {} : { attachments: [...a.attachments] }),
        ...(a.title.trim() === '' ? {} : { title: a.title.trim() }),
        ...(a.budget === undefined ? {} : { budget: a.budget }),
        ...(a.base === undefined ? {} : { base: a.base }),
        ...(a.fromPr && { fromPr: a.fromPr }),
        expectedWorkflow: await expectedOf(engine, a),
      });
      return session;
    },
    onMutate: (a) => {
      setError(null);
      background?.start(a);
    },
    onSuccess: (session, a) => {
      // Màn session vẽ ngay từ bản này rồi đọc lại (session có thể đã chạy tiếp trước khi màn nghe topic của nó).
      const key = ['session.get', session.id];
      qc.setQueryData(key, session);
      void qc.invalidateQueries({ queryKey: key });
      onDone(session, a);
      // Workflow dùng cho PR nhớ riêng: không đổi mặc định của session thường (F02 R7b).
      if (a.fromPr) rememberPrWorkflow(session.workflow.id);
      else void rememberWorkflow(engine, qc, a.projectId, session.workflow.id);
    },
    onError: (err) => {
      sent.current = false;
      const e = toApiError(err);
      setError(e);
      background?.failed(e);
      // Trần budget vừa đổi ở cửa sổ khác → Xem trước đang giữ trần cũ.
      if (Object.keys(e.fieldErrors ?? {}).some((k) => k.startsWith('budget.'))) void qc.invalidateQueries({ queryKey: ['workflow.preview'] });
      // Project cần tin cậy lại: badge ⚠ của cây chưa biết (không có topic mang `health`, F01 Q3) → đọc lại cây.
      if (e.code === 'trust_required') void qc.invalidateQueries({ queryKey: ['session.tree'] });
      // Engine vừa đọc lại project và fetch base: lý do chặn, dòng base đang hiện có thể đã cũ.
      if (e.code === 'trust_required' || e.reason !== undefined) for (const k of ['projects.health', 'workflow.preview']) void qc.invalidateQueries({ queryKey: [k] });
      // AC-10-48: PR khác bản đã xem → đọc lại để hiện bản mới; chưa bắt đầu được tới khi đọc xong.
      if (PR_SOURCE_CHANGED.some((r) => r === e.reason)) void qc.invalidateQueries({ queryKey: ['pr.source'] });
      // AC-05-18: bản ở base khác bản đã xem → đọc lại danh sách (tham số có thể đổi) và Xem trước; nội dung đã nhập giữ nguyên.
      if (e.reason === WORKFLOW_CHANGED) void qc.invalidateQueries({ queryKey: ['workflow.list'] });
    },
  });
  const create = (a: CreateArgs) => {
    if (sent.current) return;
    sent.current = true;
    mutation.mutate(a);
  };
  return { create, pending: mutation.isPending, error, clearError: () => setError(null) };
}

/** Lịch sử yêu cầu (F02 R11): `prev` / `next` trả nội dung cần đặt vào ô, `undefined` = không đổi. */
export function useRequestHistory() {
  const list = useRef<string[]>(loadHistory());
  const draft = useRef('');
  const [index, setIndex] = useState(-1);
  function go(next: number, current: string): string | undefined {
    if (next < -1 || next >= list.current.length) return undefined;
    if (index === -1) draft.current = current;
    setIndex(next);
    return next === -1 ? draft.current : list.current[next];
  }
  return {
    browsing: index >= 0,
    prev: (current: string) => go(index + 1, current),
    next: (current: string) => go(index - 1, current),
    reset: () => setIndex(-1),
    remember: (text: string) => {
      list.current = pushHistory(text);
    },
  };
}
