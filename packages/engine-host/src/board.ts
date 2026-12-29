// Nối cổng của engine vào `service-board` (F17, plan §3): cài đặt trạm và khoá máy do main cất.
import { API_VERSION, ApiFailure, apiError, type ApiOutput, DEFAULT_BOARD_SETTINGS } from '@aidev/contracts';
import type { HandlerRegistrar } from '@aidev/kernel';
import { type BoardDeps, registerBoardHandlers, type SessionPort } from '@aidev/service-board';
import { createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import type { RouterHost } from './router.ts';
import type { StationKeyPort } from './station-key.ts';

type Preview = ApiOutput<'workflow.preview'>;

const UNREADABLE = { version: null, blocked: 'workflow_invalid', agentReady: false } as const;

/** Hỏi qua router như màn hình, nên bản người dùng nhận là bản hộp Session mới cũng hiện. */
export function workflowPort(dispatch: RouterHost['dispatch'] | undefined): BoardDeps['workflow'] {
  let seq = 0;
  const ask = (name: string, input: unknown) => dispatch?.({ apiVersion: API_VERSION, id: `engine-host:board:${seq++}`, kind: 'query', name, input }) ?? null;
  /** Cùng điều kiện `session.create` sẽ kiểm (F12 R2b): tập lệnh đã đổi thì chặn hẳn, chưa tin cậy thì chỉ chặn workflow có bước `check`. */
  async function projectBlocked(projectId: string, steps: Preview['steps']): Promise<boolean> {
    const res = await ask('projects.list', {});
    const project = res?.ok ? (res.output as ApiOutput<'projects.list'>).items.find((p) => p.project.id === projectId)?.project : undefined;
    const state = project?.trust.state ?? 'needs_retrust';
    return state === 'needs_retrust' || (state === 'untrusted' && steps.some((s) => s.uses === 'check'));
  }
  return async (projectId, workflowId) => {
    const res = await ask('workflow.preview', { id: workflowId, projectId });
    if (!res?.ok) return { ...UNREADABLE, blocked: res?.error.reason === 'workflow_not_found' ? 'workflow_missing' : 'workflow_invalid' };
    const { workflow, trust, steps, agents } = res.output as Preview;
    if (!workflow) return UNREADABLE;
    const blocked = trust === 'untrusted' ? 'workflow_untrusted' : (await projectBlocked(projectId, steps)) ? 'project_untrusted' : null;
    return { version: { source: workflow.source, hash: workflow.hash }, blocked, agentReady: agents.every((a) => a.selected !== null) };
  };
}

/** `session.create` đi qua router như từ màn hình: cùng cổng tin cậy, hàng đợi, ngân sách và bước duyệt (R16). */
export function sessionPort(dispatch: RouterHost['dispatch'] | undefined, tokenCap: () => number): SessionPort {
  let seq = 0;
  async function call<T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> {
    const res = await dispatch?.({ apiVersion: API_VERSION, id: `engine-host:board-session:${seq++}`, kind, name, input });
    if (!res) throw new ApiFailure(apiError('unsupported', 'Chưa nối cổng tạo session', { reason: 'not_configured' }));
    if (!res.ok) throw new ApiFailure(res.error);
    return res.output as T;
  }
  return {
    tokenCap,
    hasPlanApproval: async (projectId, id) => (await call<ApiOutput<'workflow.get'>>('query', 'workflow.get', { id, projectId })).workflow.params?.['approvePlan']?.type === 'boolean',
    create: async (input) => (await call<ApiOutput<'session.create'>>('command', 'session.create', input)).session.id,
    cancel: async (sessionId) => void (await call('command', 'session.cancel', { sessionId })),
  };
}

export interface BoardWiring {
  key: StationKeyPort;
  dispatch: RouterHost['dispatch'] | undefined;
  onEdited(listener: () => void): void;
  onClose: ((stop: () => void) => void) | undefined;
  onError: ((err: unknown) => void) | undefined;
}

export function boardRegistrar({ key, dispatch, onEdited, onClose, onError }: BoardWiring): HandlerRegistrar {
  return (r) => {
    const settings = createSettingsStore(r.services);
    const projects = createProjectStore(r.services.db);
    const stop = registerBoardHandlers(r, {
      key, settings: { get: () => settings.get().board ?? DEFAULT_BOARD_SETTINGS, write: (patch) => settings.writeBoard(patch), onEdited },
      workflow: workflowPort(dispatch), sessions: sessionPort(dispatch, () => settings.get().budget.session.tokens), onError,
      projects: {
        linked: () => projects.active().filter((p) => p.meta.settings.board).map((p) => p.id),
        link: (id, stationProjectId) => projects.linkStation(id, stationProjectId),
        get(id) {
          const p = projects.getActive(id);
          return p && { remote: p.meta.remote, linkedId: p.meta.settings.board?.stationProjectId ?? null };
        },
      },
    });
    onClose?.(stop);
  };
}
