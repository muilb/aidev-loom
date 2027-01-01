// Nối cổng của engine vào `service-board` (F17, plan §3): cài đặt trạm và khoá máy do main cất.
import { withRefView } from '@aidev/adapter-git';
import { API_VERSION, ApiFailure, type ApiName, apiError, type ApiOutput, type ApiParsedInput, type Card, DEFAULT_BOARD_SETTINGS, type ExpectedWorkflow, type PrContinues, samePr, type Workflow } from '@aidev/contracts';
import { forkSession, type HandlerRegistrar, runtimeOf } from '@aidev/kernel';
import { type BoardDeps, registerBoardHandlers, type ReworkPort, type SessionPort } from '@aidev/service-board';
import { createNoteStore, type NoteStation, userContent, userLesson } from '@aidev/service-memory-notes';
import { createPrStore } from '@aidev/service-pr-feedback';
import type { ConfigGitPort } from '@aidev/service-config';
import { createProjectStore, readTeamLock } from '@aidev/service-project';
import { createSettingsStore } from '@aidev/service-settings';
import { askShared } from './ask-shared.ts';
import type { PrCardPort } from '@aidev/service-pr-review';
import type { RouterHost } from './router.ts';
import type { StationKeyPort } from './station-key.ts';

type Preview = ApiOutput<'workflow.preview'>;

/** Một lần tra workflow lâu hơn chừng này thì coi như không đọc được: bảng việc không đứng chờ một lệnh git bị treo. */
const LOOK_MS = 30_000;
const UNREADABLE = { version: null, blocked: 'workflow_invalid', params: {}, agentReady: false } as const;

type Trust = Preview['trust'];
interface Flow extends ExpectedWorkflow {
  trust: Trust;
  steps: readonly { uses: string }[];
}

type Params = ReturnType<typeof cardParams>;
type Seen = Flow & { params: Params; agentReady: boolean };

/** Gọi qua router như màn hình, nên bản người dùng nhận là bản hộp Session mới cũng hiện. Lỗi giữ nguyên mã. */
export function caller(dispatch: RouterHost['dispatch'] | undefined) {
  let seq = 0;
  return async function call<N extends ApiName>(kind: 'query' | 'command', name: N, input: unknown): Promise<ApiOutput<N>> {
    const res = await dispatch?.({ apiVersion: API_VERSION, id: `engine-host:board:${seq++}`, kind, name, input });
    if (!res) throw new ApiFailure(apiError('unsupported', 'Chưa nối router của engine', { reason: 'not_configured' }));
    if (!res.ok) throw new ApiFailure(res.error);
    return res.output as ApiOutput<N>;
  };
}
/** Project còn bật ghi nhớ tạm và nhóm không cấm (F15 R36, R37). Chưa đọc được luật của nhóm thì ném: chưa biết, không phải được phép. */
export function notesEnabled(dispatch: RouterHost['dispatch'] | undefined, config: ConfigGitPort | undefined, projects: Pick<ReturnType<typeof createProjectStore>, 'getActive'>) {
  const call = caller(dispatch);
  return async (projectId: string): Promise<boolean> => {
    const row = projects.getActive(projectId);
    const [memory, team] = await Promise.all([call('query', 'memory.config', { projectId }), row && config ? readTeamLock(config, row) : null]);
    if (team === null || team.unreadable) throw new ApiFailure(apiError('conflict', 'Chưa đọc được ràng buộc nhóm', { reason: 'team_config_invalid' }));
    return memory.effective.consolidate !== 'off' && team.restrict.memoryProposals !== 'deny';
  };
}
/** Kết quả của `work`, hoặc `late` khi quá hạn. */
async function within<T, L>(ms: number, work: Promise<T>, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<L>((resolve) => (timer = setTimeout(resolve, ms, late)));
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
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

/** Tham số session của thẻ (F17 R7). Chỗ duy nhất tính bộ này: điều kiện nhận thẻ và lúc tạo session cùng dùng kết quả. */
const cardParams = (w: Pick<Workflow, 'params'>, size: Card['size']): { approvePlan?: true } => (size === 'M' && w.params?.['approvePlan']?.type === 'boolean' ? { approvePlan: true } : {});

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
  const selected = (agents: Preview['agents']): boolean => agents.every((a) => a.selected !== null || a.optional === true);
  /** Lần sửa: `workflow.trustInfo` không nói về agent, nên xem các vai trò của bản hiện tại; không xem được thì để `session.fork` trả lời. */
  const forkAgents = (projectId: string, id: string, params: Params): Promise<boolean> => call('query', 'workflow.preview', { id, projectId, params }).then((o) => selected(o.agents), () => true);
  async function previewed(projectId: string, id: string, size: Card['size']): Promise<Seen | null> {
    // Chỉ cỡ M mới có tham số, nên thẻ cỡ khác không cần đọc khai báo.
    const params = size === 'M' ? cardParams((await call('query', 'workflow.get', { id, projectId })).workflow, size) : {};
    const { workflow, trust, steps, agents } = await call('query', 'workflow.preview', { id, projectId, params });
    return workflow ? { source: workflow.source, hash: workflow.hash, trust, steps, params, agentReady: selected(agents) } : null;
  }
  async function forked(projectId: string, id: string, forkFrom: string, size: Card['size']): Promise<Seen> {
    const flow = await forkedWorkflow(call, projectId, id, forkFrom);
    const params = cardParams(flow.workflow, size);
    return { ...flow, params, agentReady: await forkAgents(projectId, id, params) };
  }
  const look: BoardDeps['workflow'] = async (projectId, id, forkFrom, size) => {
    try {
      const flow = await (forkFrom === null ? previewed(projectId, id, size) : forked(projectId, id, forkFrom, size));
      if (!flow) return UNREADABLE;
      const blocked = flow.trust === 'untrusted' ? 'workflow_untrusted' : (await projectBlocked(projectId, flow.steps)) ? 'project_untrusted' : null;
      return { version: { source: flow.source, hash: flow.hash }, blocked, params: flow.params, agentReady: flow.agentReady };
    } catch (err) {
      const reason = reasonOf(err);
      if (forkFrom !== null && FORK_LOST.has(reason)) return 'fork_lost';
      // `state`: session trước chưa kết thúc nên chưa tách ra được, đợi nó xong.
      return { ...UNREADABLE, blocked: reason === 'workflow_not_found' ? 'workflow_missing' : reason === 'state' ? 'not_ready' : 'workflow_invalid' };
    }
  };
  // Một lần tra hỏi cùng một ref gần chục lần, mỗi lần ba tiến trình git: bảng, màn nhận việc và máy tự lấy thẻ đều tra ở mỗi lần đọc.
  // Lệnh git trong đó cũng nhận hạn này, vì danh mục workflow dùng chung lần đọc đang chạy: lệnh treo còn sống thì hỏi lại vẫn chờ nó.
  return askShared((...asked) => within(LOOK_MS, withRefView(() => look(...asked), LOOK_MS), UNREADABLE));
}

/** Tách session rồi đẩy tiếp vào PR đang review (F10 R8b): lệnh `session.fork` của màn hình không có phần này. Trả mã session. */
export type ContinuePort = (input: ApiParsedInput<'session.fork'>, continues: PrContinues) => Promise<string>;

/** Tạo session qua router như từ màn hình: cùng cổng tin cậy, hàng đợi, ngân sách và bước duyệt (R16). */
export function sessionPort(dispatch: RouterHost['dispatch'] | undefined, tokenCap: () => number, fixes: SessionPort['fixes'], continuePr?: ContinuePort): SessionPort {
  const call = caller(dispatch);
  return {
    tokenCap, fixes,
    async create({ projectId, ...input }, forkFrom, continues) {
      if (forkFrom !== null && continues !== null) {
        if (!continuePr) throw new ApiFailure(apiError('unsupported', 'Máy này chưa sửa tiếp trong PR được', { reason: 'not_configured' }));
        return continuePr({ sessionId: forkFrom, ...input }, continues);
      }
      const made = forkFrom === null ? call('command', 'session.create', { projectId, ...input }) : call('command', 'session.fork', { sessionId: forkFrom, ...input });
      return (await made).session.id;
    },
    cancel: async (sessionId) => void (await call('command', 'session.cancel', { sessionId })),
  };
}

/** Thẻ đang "Chờ review" với link PR này (F10 R14); null = không có, hoặc project chưa ghép bảng việc. */
export function cardInReview(dispatch: RouterHost['dispatch'] | undefined): (pr: { projectId: string; prUrl: string }) => Promise<string | null> {
  const call = caller(dispatch);
  return async ({ projectId, prUrl }) => {
    const { board } = await call('query', 'board.get', { projectId }).catch((err: unknown) => {
      // Máy không nối trạm, hoặc trạm chưa trả lời: màn góp ý vẫn phải mở được.
      if (err instanceof ApiFailure && err.error.code !== 'internal') return { board: null };
      throw err;
    });
    return board?.cards.find(({ card }) => card.state === 'review' && card.prUrl !== null && samePr(card.prUrl, prUrl))?.card.id ?? null;
  };
}

/** Tên người viết khi trạm không còn thành viên đó, như GitHub ghi tài khoản đã xoá. */
const GONE = 'ghost';

/**
 * Nội dung thẻ cho session review PR của thẻ (F17 R21b): chỉ đọc trạm. Đây là đường duy nhất đưa bình luận trên thẻ tới agent (R16).
 * Không đọc được bình luận thì báo lỗi, không gửi thẻ thiếu bình luận mà người bấm không biết.
 */
export function cardForReview(dispatch: RouterHost['dispatch'] | undefined): PrCardPort {
  const call = caller(dispatch);
  const unreadable = () => new ApiFailure(apiError('conflict', 'Chưa đọc được thẻ từ trạm', { reason: 'card_unreadable' }));
  return async ({ projectId, cardId, prUrl }) => {
    const { board } = await call('query', 'board.get', { projectId });
    // Chưa có bảng nào từ trạm thì chưa biết thẻ còn hay không: khác với thẻ đã rời "Chờ review".
    if (!board) throw unreadable();
    const card = board.cards.find((c) => c.card.id === cardId)?.card;
    if (card?.state !== 'review' || card.prUrl === null || !samePr(card.prUrl, prUrl)) return null;
    const { log } = await call('query', 'board.card', { projectId, cardId });
    if (!log) throw unreadable();
    const names = new Map(board.members.map((m) => [m.id, m.name]));
    return {
      title: card.title, request: card.request, criteria: [...card.criteria], rework: [...card.rework],
      comments: log.comments.map((c) => ({ id: c.id, author: names.get(c.memberId) ?? GONE, at: c.at, text: c.text })),
    };
  };
}

export interface BoardWiring {
  key: StationKeyPort;
  dispatch: RouterHost['dispatch'] | undefined;
  /** Đọc `.aidev/` của project, để biết luật của nhóm. */
  config: ConfigGitPort | undefined;
  onEdited(listener: () => void): void;
  /** "Dừng hết" vừa được bấm: phần giao sửa theo góp ý đang chạy dở phải dừng (F17 R17). */
  onStopAll(): void;
  /** PR của lần sửa; hỏi lúc dùng vì phần góp ý đăng ký sau. `null` = máy không đọc được PR nào. */
  rework(): ReworkPort | null;
  /** Phần gửi ghi nhớ lên trạm, cho lệnh `memory.note.*`. */
  onNotes(station: NoteStation): void;
  /** Vừa hỏi được trạm: báo nốt link PR bài học (F17 R52). */
  onOnline(): void;
  onClose: ((stop: () => void) => void) | undefined;
  onError: ((err: unknown) => void) | undefined;
}

export function boardRegistrar({ key, dispatch, config, onEdited, onStopAll, rework, onNotes, onOnline, onClose, onError }: BoardWiring): HandlerRegistrar {
  return (r) => {
    const settings = createSettingsStore(r.services);
    const projects = createProjectStore(r.services.db);
    const feedback = createPrStore(r.services);
    const rt = runtimeOf(r.services);
    const continuePr: ContinuePort | undefined = rt && (async (input, continues) => (await forkSession(r.services, rt, r.publish.bind(r), input, { sha: continues.sha, continues })).id);
    const stop = registerBoardHandlers(r, {
      notes: { store: createNoteStore(r.services), enabled: notesEnabled(dispatch, config, projects), attach: onNotes, onOnline, content: userContent, lesson: userLesson },
      pr: { look: async (id) => (await rework()?.look(id)) ?? null, refresh: async (id, maxAgeMs) => rework()?.refresh(id, maxAgeMs) },
      key, settings: { get: () => settings.get().board ?? DEFAULT_BOARD_SETTINGS, write: (patch) => settings.writeBoard(patch), onEdited },
      workflow: workflowPort(dispatch), sessions: sessionPort(dispatch, () => settings.get().budget.session.tokens, { ids: () => feedback.fixSessions(), stopStarting: onStopAll }, continuePr), onError,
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
