// Dữ liệu + hành động của hộp thoại Session mới, qua Engine API (TanStack Query; khoá cache `[tên API, input]`).
import type { ApiError, ApiInput, ApiName, ApiOutput, Params, SessionDetail, WorkflowSummary } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../engine/transport.ts';
import { loadHistory, pushHistory } from './history.ts';
import { CHAT_WORKFLOW_ID, pickWorkflow } from './model.ts';

export function engineQuery<N extends ApiName>(engine: EngineTransport, name: N, input: ApiInput<N>) {
  return { queryKey: [name, input] as const, queryFn: (): Promise<ApiOutput<N>> => engine.call(name, input) };
}

const projectInput = (projectId: string | null) => (projectId === null ? {} : { projectId });

/** Project, danh sách workflow, workflow đang chọn (mặc định theo project, AC-02-09) và Xem trước (R6). */
export function useNewSessionData(projectProp: string | null | undefined, workflowProp: string | undefined) {
  const engine = useEngine();
  const settings = useQuery(engineQuery(engine, 'settings.get', {}));
  const projects = useQuery(engineQuery(engine, 'projects.list', {}));
  const [projectChoice, setProjectChoice] = useState<string | null | undefined>(undefined);
  const projectId = projectChoice !== undefined ? projectChoice : (projectProp ?? settings.data?.ui.selectedProjectId ?? null);
  const projectItems = projects.data?.items.map((i) => i.project) ?? [];
  const project = projectItems.find((p) => p.id === projectId) ?? null;

  const workflowsQ = useQuery(engineQuery(engine, 'workflow.list', projectInput(projectId)));
  const workflows = workflowsQ.data?.items ?? [];
  const [workflowChoice, setWorkflowChoice] = useState<string | undefined>(workflowProp);
  const workflow = pickWorkflow(workflows, workflowChoice, settings.data?.ui.lastWorkflow[projectId ?? 'none']);

  const preview = useQuery({
    ...engineQuery(engine, 'workflow.preview', { id: workflow?.id ?? CHAT_WORKFLOW_ID, ...projectInput(projectId), params: {} }),
    enabled: workflow !== undefined,
  });

  return {
    settings,
    projectId,
    project,
    projectItems,
    setProjectId: (id: string | null) => setProjectChoice(id),
    workflowsQ,
    workflows,
    workflow,
    setWorkflowId: setWorkflowChoice,
    preview,
    loading: workflowsQ.isPending || settings.isPending,
  };
}

export interface CreateArgs {
  workflow: WorkflowSummary;
  projectId: string | null;
  request: string | null;
  params: Params;
  title: string;
  /** `ui.lastWorkflow` hiện tại, để gộp khi lưu workflow vừa dùng. */
  lastWorkflow: Partial<Record<string, string>>;
}

/** `session.create`; xong thì nhớ workflow theo project (AC-02-09) rồi gọi `onDone`. Lỗi → `error` (ApiError). */
export function useCreateSession(onDone: (s: SessionDetail, args: CreateArgs) => void) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [error, setError] = useState<ApiError | null>(null);
  const mutation = useMutation({
    mutationFn: async (a: CreateArgs) => {
      const { session } = await engine.call('session.create', {
        workflowId: a.workflow.id,
        ...projectInput(a.projectId),
        ...(a.request === null ? {} : { request: a.request }),
        params: a.params,
        ...(a.title.trim() === '' ? {} : { title: a.title.trim() }),
      });
      return session;
    },
    onMutate: () => setError(null),
    onSuccess: async (session, a) => {
      try {
        const lastWorkflow = { ...a.lastWorkflow, [a.projectId ?? 'none']: session.workflow.id };
        await engine.call('settings.update', { ui: { lastWorkflow } });
        await qc.invalidateQueries({ queryKey: ['settings.get'] });
      } catch {
        // Không chặn: session đã tạo, lần sau chỉ mất mặc định.
      }
      onDone(session, a);
    },
    onError: (err) => {
      const e = toApiError(err);
      setError(e);
      // Project cần tin cậy lại: badge ⚠ của cây chưa biết (không có topic mang `health`, F01 Q3) → đọc lại cây.
      if (e.code === 'trust_required') void qc.invalidateQueries({ queryKey: ['session.tree'] });
    },
  });
  return { create: mutation.mutate, pending: mutation.isPending, error };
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
