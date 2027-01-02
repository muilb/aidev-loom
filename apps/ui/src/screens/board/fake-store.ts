// Trạng thái trong bộ nhớ của engine giả bảng việc, cùng phần đọc bảng và nối trạm (F17 §6; T-17-18). Người dùng máy này là An.
import {
  ApiFailure, apiError, cardAgentRequest, cardHashInput,
  type boardCommands, type boardQueries, type ApiOutput, type ApiParsedInput, type BoardCard, type BoardSettings, type BoardSnapshot, type BoardStatus, type BoardTopicEvent, type Card,
  type CardLog, type StationNote, type StationProject,
} from '@aidev/contracts';
import { FAKE_PROJECT_IDS } from '../projects/fake.ts';
import { defaultFakeBoard, FAKE_DEVICES, FAKE_JOINED, FAKE_MEMBERS, fakeBoardStatus, fakeId } from './fake-data.ts';

type Name = keyof typeof boardCommands | keyof typeof boardQueries;
export type Handlers = { [N in Name]: (i: ApiParsedInput<N>) => ApiOutput<N> };
type Reason = 'note_changed' | 'already_decided' | 'drafts_sending' | 'limit_reached' | 'card_changed' | 'transition_not_allowed' | 'project_not_linked' | 'station_offline' | 'not_joined' | 'cert_not_confirmed' | 'cert_changed' | 'sprint_already_open' | 'sprint_cards' | 'project_exists' | 'card_claimed' | 'claim_expired' | 'not_accepted' | 'plan_changed' | 'plan_not_ready' | 'plan_sending';

export interface FakeNotes {
  notes?: StationNote[];
  refused?: number;
  closedAt?: number | null;
  /** Trạm chưa nhận ghi nhớ. */
  old?: boolean;
}

export interface FakeBoardOptions {
  /** Ghi nhớ của các sprint trên trạm. */
  notes?: FakeNotes;
  status?: Partial<BoardStatus>;
  /** Theo id project trên máy này; vắng = chưa ghép. */
  boards?: Record<string, BoardSnapshot>;
  /** Project trên trạm chưa ghép với máy này. */
  stationProjects?: StationProject[];
  /** Nơi nhận event của topic `board`. */
  emit?: (events: BoardTopicEvent[]) => void;
  /** Chờ trước mỗi thẻ khi đưa kế hoạch sprint đi. */
  planStepMs?: number;
  /** Danh tính trạm cấp, để engine giả của Settings ghi `settings.board.joined`; `null` = đã ngắt. */
  onJoined?: (joined: BoardSettings['joined']) => void;
  /** Như trên, cho `settings.board.paused`. */
  onPaused?: (paused: boolean) => void;
  /** Như engine thật: xác nhận dấu thì lưu cả địa chỉ lẫn chứng chỉ. */
  onCert?: (address: string, fingerprint: string) => void;
}

export const ok = { ok: true } as const;
export const ME = FAKE_MEMBERS.an;
export const FAKE_FINGERPRINT = 'ab12'.repeat(16);
export const fail = (reason: Reason): never => { throw new ApiFailure(apiError('conflict', 'fake: board', { reason })); };
export const notFound = (): never => { throw new ApiFailure(apiError('not_found', 'fake: board')); };
/** Đủ để khác nhau khi nội dung khác; không phải SHA-256. */
const fakeHash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(64, '0');

/** Trạng thái chung của engine giả; các lệnh ghi thẻ và sprint ở `fake-commands.ts`. */
export function createStore(opts: FakeBoardOptions) {
  let status = fakeBoardStatus(opts.status);
  let certOk = status.connection !== 'not_joined';
  let nextId = 100;
  const newId = (kind: Parameters<typeof fakeId>[0]) => fakeId(kind, nextId++);
  const boards = new Map(Object.entries(opts.boards ?? { [FAKE_PROJECT_IDS.webShop]: defaultFakeBoard() }));
  const others = opts.stationProjects ?? [{ id: fakeId('P', 2), key: 'API', name: 'api', repoUrl: null }];
  /** Mã băm nội dung đã nhận, theo thẻ. */
  const accepted = new Map<string, string>();
  const logs = new Map<string, CardLog>();
  const sessions = new Map<string, string>();

  /** Chạy khi nối lại trạm sau khi đã ngắt. */
  const rejoined: (() => void)[] = [];
  const setStatus = (over: Partial<BoardStatus>) => {
    if (status.connection === 'not_joined' && over.connection === 'online') rejoined.forEach((f) => f());
    status = { ...status, ...over };
    opts.emit?.([{ type: 'status', status }]);
  };
  const changed = (projectId: string) => opts.emit?.([{ type: 'changed', projectId, cardId: null }]);
  const boardOf = (projectId: string) => boards.get(projectId) ?? fail('project_not_linked');
  const cardOf = (projectId: string, cardId: string) => boardOf(projectId).cards.find((c) => c.card.id === cardId) ?? notFound();
  const contentHash = (c: Card) => fakeHash(cardHashInput(c));
  const acceptOf = (c: Card) => (accepted.has(c.id) ? (accepted.get(c.id) === contentHash(c) ? 'accepted' : 'stale') : 'none');
  const local = ({ card, claim }: BoardCard) => ({
    cardId: card.id, accept: acceptOf(card), sessionId: sessions.get(card.id) ?? null,
    needsPrLink: card.state === 'doing' && card.prUrl === null && claim?.deviceId === FAKE_DEVICES.anPc,
  }) as const;
  const logOf = (cardId: string) => {
    const log = logs.get(cardId) ?? { comments: [], history: [] };
    logs.set(cardId, log);
    return log;
  };
  /** Mọi lệnh ghi cần đang nối trạm (R24). */
  const writable = () => void (status.connection === 'online' || fail(status.connection === 'not_joined' ? 'not_joined' : 'station_offline'));
  return {
    accepted, acceptOf, boardOf, boards, cardOf, changed, contentHash, local, logOf, newId, others, rejoined, sessions, setStatus, writable,
    status: () => status,
    certOk: () => certOk,
    confirmCert: (address: string) => {
      certOk = true;
      opts.onCert?.(address, FAKE_FINGERPRINT);
    },
    onJoined: (joined: BoardSettings['joined']) => opts.onJoined?.(joined),
    setPaused: (paused: boolean) => {
      opts.onPaused?.(paused);
      setStatus({ waiting: paused ? [{ reason: 'paused' }] : [] });
    },
  };
}
export type Store = ReturnType<typeof createStore>;

export function queryHandlers(s: Store) {
  const { acceptOf, boardOf, boards, cardOf, contentHash, local, logOf, others } = s;
  return {
    'board.status': () => s.status(),
    'board.projects': ({ projectId }) => {
      const linked = boards.get(projectId)?.project;
      const used = [...boards.values()].map((b) => b.project);
      return { items: [...used, ...others.filter((o) => !used.some((p) => p.id === o.id))], linkedId: linked?.id ?? null, suggestedId: linked ? null : (others[0]?.id ?? null) };
    },
    'board.get': ({ projectId }) => ({ board: boards.get(projectId) ?? null, local: boards.get(projectId)?.cards.map(local) ?? [], syncedAt: boards.has(projectId) ? s.status().syncedAt : null }),
    'board.card': ({ projectId, cardId }) => {
      const row = cardOf(projectId, cardId);
      return { ...row, local: local(row), log: s.status().connection === 'online' ? logOf(cardId) : null };
    },
    'board.acceptPreview': ({ projectId }) => ({
      items: boardOf(projectId).cards.map((c) => c.card).filter((c) => c.state === 'ready' && c.mode === 'agent' && c.assigneeId === ME && acceptOf(c) !== 'accepted').map((c) => ({
        cardId: c.id, contentHash: contentHash(c), agentRequest: cardAgentRequest(c), workflow: { source: 'built-in' as const, hash: fakeHash(c.workflow) }, fromBase: false, blocked: null, pr: null,
        size: c.size, workflowId: c.workflow,
      })),
    }),
  } satisfies Partial<Handlers>;
}

export function stationHandlers(s: Store) {
  const { boards, changed, newId, others, sessions, setStatus, writable } = s;
  return {
    'board.probe': () => ({ fingerprint: FAKE_FINGERPRINT, known: s.certOk() ? 'same' : 'none' }),
    'board.confirmCert': ({ address, fingerprint }) => {
      if (fingerprint !== FAKE_FINGERPRINT) fail('cert_changed');
      s.confirmCert(address);
      return ok;
    },
    'board.join': () => {
      if (!s.certOk()) fail('cert_not_confirmed');
      s.onJoined(FAKE_JOINED);
      setStatus({ connection: 'online' });
      return { member: { id: ME, name: 'An' } };
    },
    'board.leave': () => (s.onJoined(null), setStatus({ connection: 'not_joined' }), ok),
    'board.linkProject': ({ projectId, target }) => {
      writable();
      if (target === null) boards.delete(projectId);
      else {
        const known = [...others, defaultFakeBoard().project];
        if ('newKey' in target && known.some((p) => p.key === target.newKey)) fail('project_exists');
        const project = 'newKey' in target ? { id: newId('P'), key: target.newKey, name: target.name, repoUrl: null } : (known.find((p) => p.id === target.stationProjectId) ?? notFound());
        const sample = defaultFakeBoard();
        boards.set(projectId, project.id === sample.project.id ? sample : { ...sample, project, sprints: [], cards: [] });
      }
      changed(projectId);
      return ok;
    },
    'board.pause': () => (s.setPaused(true), ok),
    'board.resume': () => (s.setPaused(false), ok),
    'board.stopAll': () => {
      s.setPaused(true);
      const cancelled = sessions.size;
      sessions.clear();
      return { cancelled };
    },
  } satisfies Partial<Handlers>;
}
