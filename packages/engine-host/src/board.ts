// Nối cổng của engine vào `service-board` (F17, plan §3): cài đặt trạm và khoá máy do main cất.
import { API_VERSION, ApiFailure, type ApiName, apiError, type ApiOutput, DEFAULT_BOARD_SETTINGS, type ExpectedWorkflow, type Workflow } from '@aidev/contracts';
import type { HandlerRegistrar } from '@aidev/kernel';
import { type BoardDeps, registerBoardHandlers, type SessionPort } from '@aidev/service-board';
import { createProjectStore } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import type { RouterHost } from './router.ts';
import type { StationKeyPort } from './station-key.ts';

type Preview = ApiOutput<'workflow.preview'>;

type Trust = Preview['trust'];
interface Flow extends ExpectedWorkflow {
  trust: Trust;
  steps: readonly { uses: string }[];
}

/** Gọi qua router như màn hình, nên bản người dùng nhận là bản hộp Session mới cũng hiện. Lỗi giữ nguyên mã. */
function caller(dispatch: RouterHost['dispatch'] | undefined) {
  let seq = 0;
  return async function call<N extends ApiName>(kind: 'query' | 'command', name: N, input: unknown): Promise<ApiOutput<N>> {
    const res = await dispatch?.({ apiVersion: API_VERSION, id: `engine-host:board:${seq++}`, kind, name, input });
    if (!res) throw new ApiFailure(apiError('unsupported', 'Chưa nối router của engine', { reason: 'not_configured' }));
    if (!res.ok) throw new ApiFailure(res.error);
    return res.output as ApiOutput<N>;
  };
}
type Call = ReturnType<typeof caller>;
const reasonOf = (err: unknown): string | undefined => (err instanceof ApiFailure ? err.error.reason : undefined);

/** Bản mà `session.fork` sẽ chạy: file của project ở commit cuối của session nguồn, không có thì bản của người dùng hoặc built-in (02 §3.9). */
async function forkedWorkflow(call: Call, projectId: string, id: string, forkFrom: string): Promise<Flow & { workflow: Workflow }> {
  try {
    const { workflow, file, state } = await call('query', 'workflow.trustInfo', { projectId, id, forkFrom });
    return { workflow, steps: workflow.steps, source: 'project', hash: file.sha256, trust: state };
  } catch (err) {
    if (reasonOf(err) !== 'workflow_not_found') throw err;
    const { workflow, source, hash } = await call('query', 'workflow.get', { id });
    return { workflow, steps: workflow.steps, source, hash, trust: 'not_required' };
  }
}

/** Session trước không còn gì để tách ra: commit cuối không có trong repo, hoặc nó không có worktree. */
const FORK_LOST = new Set<string | undefined>(['base_unavailable', 'fork_needs_worktree']);

export function workflowPort(dispatch: RouterHost['dispatch'] | undefined): BoardDeps['workflow'] {
  const call = caller(dispatch);
  /** Cùng điều kiện `session.create` sẽ kiểm (F12 R2b): tập lệnh đã đổi thì chặn hẳn, chưa tin cậy thì chỉ chặn workflow có bước `check`. */
  async function projectBlocked(projectId: string, steps: Flow['steps']): Promise<boolean> {
    const project = await call('query', 'projects.list', {}).then((o) => o.items.find((p) => p.project.id === projectId)?.project, () => undefined);
    const state = project?.trust.state ?? 'needs_retrust';
    return state === 'needs_retrust' || (state === 'untrusted' && steps.some((s) => s.uses === 'check'));
  }
  async function previewed(projectId: string, id: string): Promise<Flow | null> {
    const { workflow, trust, steps } = await call('query', 'workflow.preview', { id, projectId });
    return workflow ? { source: workflow.source, hash: workflow.hash, trust, steps } : null;
  }
  return async (projectId, id, forkFrom) => {
    try {
      const flow = await (forkFrom === null ? previewed(projectId, id) : forkedWorkflow(call, projectId, id, forkFrom));
      if (!flow) return { version: null, blocked: 'workflow_invalid' };
      const blocked = flow.trust === 'untrusted' ? 'workflow_untrusted' : (await projectBlocked(projectId, flow.steps)) ? 'project_untrusted' : null;
      return { version: { source: flow.source, hash: flow.hash }, blocked };
    } catch (err) {
      const reason = reasonOf(err);
      if (forkFrom !== null && FORK_LOST.has(reason)) return 'fork_lost';
      // `state`: session trước chưa kết thúc nên chưa tách ra được, đợi nó xong.
      return { version: null, blocked: reason === 'workflow_not_found' ? 'workflow_missing' : reason === 'state' ? 'not_ready' : 'workflow_invalid' };
    }
  };
}

/** Tạo session qua router như từ màn hình: cùng cổng tin cậy, hàng đợi, ngân sách và bước duyệt (R16). */
export function sessionPort(dispatch: RouterHost['dispatch'] | undefined, tokenCap: () => number): SessionPort {
  const call = caller(dispatch);
  return {
    tokenCap,
    async hasPlanApproval(projectId, id, forkFrom) {
      const { workflow } = await (forkFrom === null ? call('query', 'workflow.get', { id, projectId }) : forkedWorkflow(call, projectId, id, forkFrom));
      return workflow.params?.['approvePlan']?.type === 'boolean';
    },
    async create({ projectId, ...input }, forkFrom) {
      const made = forkFrom === null ? call('command', 'session.create', { projectId, ...input }) : call('command', 'session.fork', { sessionId: forkFrom, ...input });
      return (await made).session.id;
    },
  };
}

export interface BoardWiring {
  key: StationKeyPort;
  dispatch: RouterHost['dispatch'] | undefined;
  onEdited(listener: () => void): void;
  onClose: ((stop: () => void) => void) | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export function boardRegistrar({ key, dispatch, onEdited, onClose, onError }: BoardWiring): HandlerRegistrar {
  return (r) => {
    const settings = createSettingsStore(r.services);
    const projects = createProjectStore(r.services.db);
    const stop = registerBoardHandlers(r, {
      key, settings: { get: () => settings.get().board ?? DEFAULT_BOARD_SETTINGS, write: (patch) => settings.writeBoard(patch), onEdited },
      workflow: workflowPort(dispatch), sessions: sessionPort(dispatch, () => settings.get().budget.session.tokens),
      onError,
      projects: {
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
