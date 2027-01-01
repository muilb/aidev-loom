// Dựng phần bảng việc với lõi thật và trạm giả (T-17-16).
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import {
  type BoardCard, type BoardSettings, type BoardSnapshot, type Card, type CardLog, DEFAULT_BOARD_SETTINGS, STATION_LIMITS, type StationChange, type StationKeyOutcome, type StationProject,
} from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import { afterEach, expect, vi } from 'vitest';
import { type BoardDeps, registerBoardHandlers } from '../src/index.ts';
import { HELLO, fakeStation, json, type TestCert } from '@aidev/service-station-link/testing';

export const ID = '01J0000000000000000000000A';
export const KEY = `aidst_${'ab'.repeat(32)}`;
export const CODE = 'A1'.repeat(13);
export const JOINED = { stationName: HELLO.name, memberId: ID, memberName: 'An', deviceId: ID };
/** Project trên máy này; `ID` là project đã ghép trên trạm. */
export const LOCAL = '01J0000000000000000000000B';
export const EPOCH = '01J0000000000000000000000E';
export const card = (n: number, over: Partial<Card> = {}): BoardCard => ({
  claim: null,
  card: {
    id: `01J000000000000000000001${String(n).padStart(2, '0')}`, projectId: ID, number: n, title: `Việc ${n}`, request: '', criteria: [], workflow: 'implement', size: null,
    mode: 'self', assigneeId: null, state: 'backlog', sprintId: null, position: n, blocked: null, prUrl: null, rework: [], rev: 1, createdAt: 1, updatedAt: 1, ...over,
  },
});
export const board = (cards: BoardCard[], over: Partial<BoardSnapshot> = {}): BoardSnapshot => ({
  epoch: EPOCH, seq: 5, project: { id: ID, key: 'WS', name: 'web-shop', repoUrl: null }, members: [], sprints: [], cards, ...over,
});
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** Như trạm thật: không có số thì các dòng mới nhất, có thì các dòng ngay sau số đó. */
const historyPage = (all: CardLog['history'], after: string | undefined): CardLog['history'] =>
  after === undefined ? all.slice(-STATION_LIMITS.cardLog) : all.filter((h) => h.seq > Number(after)).slice(0, STATION_LIMITS.cardLog);

/** Như trạm thật: lệnh trên thẻ trả về thẻ với số bản mới. */
function changedCard(from: BoardSnapshot | null, body: unknown): { card?: Card } {
  const { cardId, expectedRev } = ((body as { input?: unknown }).input ?? {}) as { cardId?: string; expectedRev?: number };
  const card = from?.cards.find((c) => c.card.id === cardId && c.card.rev === expectedRev)?.card;
  return card ? { card: { ...card, rev: card.rev + 1 } } : {};
}

/** Trạm nhận mọi mã mời; `refuse` giả khoá bị thu hồi; `push` đẩy một thay đổi tới app đang nghe. */
export async function station(cert?: TestCert, port?: number) {
  const s = Object.assign(await fakeStation((r, res) => {
    // Không giữ kết nối, nên một lần đứt là một lần đứt: gửi lại trên kết nối cũ có test riêng ở `client-resend.test.ts`.
    res.setHeader('connection', 'close');
    if (r.path === '/v1/hello') return json(res, s.hello);
    if (r.path === '/v1/join') return json(res, { member: { id: s.memberId, name: 'An' }, deviceId: ID, deviceKey: KEY });
    if (r.path === '/v1/commands' && s.refuseCommand && (s.unknownField === null || s.unknownField in ((r.body as { input: object }).input))) return json(res, { ok: false, error: { code: s.refuseCommand } }, 409);
    if (s.refuse) return json(res, { ok: false, error: { code: s.refuse, ...(s.refuse === 'move_refused' && { refusal: s.refusal }) } }, 401);
    if (r.path.endsWith('/board')) return s.board ? json(res, s.board) : json(res, { ok: false, error: { code: 'not_found' } }, 404);
    const log = /\/log(?:\?historyAfter=(\d+))?$/.exec(r.path);
    if (log) return void s.logHeld.then(() => (s.history ? json(res, { comments: s.comments, history: historyPage(s.history, s.ignoresAfter ? undefined : log[1]) }) : json(res, { ok: false, error: { code: 'internal' } }, 500)));
    if (r.path.includes('/changes') && s.mutesChanges) return;
    if (r.path.includes('/changes')) {
      if (!r.path.includes(`epoch=${s.board?.epoch}&`)) return json(res, { ok: false, error: { code: 'epoch_changed' } }, 409);
      res.writeHead(200).write(': nối\n\n');
      return void s.streams.push(res);
    }
    if (r.path === '/v1/commands') s.onCommand();
    if (r.path === '/v1/commands' && s.dropAfter-- <= 0 && s.dropReplies > 0) return void (s.dropReplies--, res.destroy());
    json(res, r.path === '/v1/commands' ? { ok: true, seq: s.seq, createdId: ID, ...changedCard(s.board, r.body), claimToken: `01J00000000000000000000T${String(s.claims++).padStart(2, '0')}` } : s.projects);
  }, cert, '127.0.0.1', port), {
    hello: HELLO, /** Người mà mã mời nối vào. */ memberId: ID, claims: 0, /** Số thay đổi trạm trả cho mỗi lệnh. */ seq: 1, refuse: null as string | null, refuseCommand: null as string | null, /** Trạm bản cũ: `refuseCommand` chỉ áp cho lệnh có trường này. */ unknownField: null as string | null, dropReplies: 0, /** Số lệnh được trả lời trước khi `dropReplies` có tác dụng. */ dropAfter: 0, onCommand: (): unknown => undefined, refusal: 'not_ready', projects: [] as StationProject[], board: null as BoardSnapshot | null, /** `null` = trạm không trả được lịch sử thẻ. */ history: [] as CardLog['history'] | null, comments: [] as CardLog['comments'], /** Trạm bản cũ: bỏ qua `historyAfter`. */ ignoresAfter: false, /** Trạm không trả lời lần xin nghe thay đổi nào. */ mutesChanges: false, /** Trạm chỉ trả lịch sử khi hứa hẹn này xong. */ logHeld: Promise.resolve(), streams: [] as { write(s: string): unknown; end(): unknown; destroyed: boolean }[],
    push: (c: StationChange) => s.streams.forEach((r) => r.write(`data: ${JSON.stringify(c)}\n\n`)),
  });
  cleanups.push(s.close);
  return s;
}

export function engine(saved: Partial<BoardSettings> = {}, key: string | null = null, env: KernelEnv = kernelEnv(), projects: Pick<BoardDeps['projects'], 'get'> & Partial<BoardDeps['projects']> = { get: () => undefined }, workflow: BoardDeps['workflow'] = () => Promise.resolve({ version: null, blocked: 'workflow_missing', agentReady: false }), queued: string[] = [], sessions: BoardDeps['sessions'] = { tokenCap: () => 2_000_000, hasPlanApproval: () => Promise.resolve(true), create: () => Promise.reject(new Error('chưa đặt')), cancel: () => Promise.reject(new Error('chưa đặt')), fixes: { ids: () => [], stopStarting: () => undefined } }, pr?: BoardDeps['pr']) {
  let settings = { ...DEFAULT_BOARD_SETTINGS, ...saved };
  let reads = 0;
  let edited = (): void => undefined;
  const write = (p: Partial<BoardSettings>): void => void (settings = { ...settings, ...p });
  const keys = {
    current: () => key,
    check: (): Promise<StationKeyOutcome> => Promise.resolve({ ok: true }),
    save: (k: string): Promise<StationKeyOutcome> => Promise.resolve(((key = k), { ok: true })),
    clear: (): Promise<StationKeyOutcome> => Promise.resolve(((key = null), { ok: true })),
  };
  // Như migration 008 tới 010, 012 và 020; package dịch vụ không import adapters/store. `engine-host` test với DB thật.
  env.db.exec(`ALTER TABLE sessions ADD COLUMN workspace_json TEXT;
    CREATE TABLE board_cache (project_id TEXT PRIMARY KEY, epoch TEXT, last_seq INTEGER, board_json TEXT, fetched_at INTEGER);
    CREATE TABLE board_link (claim_token TEXT PRIMARY KEY, session_id TEXT, project_id TEXT, card_id TEXT, attempt INTEGER CHECK (attempt >= 1), created_at INTEGER, closed_at INTEGER, asking_mark TEXT, sprint_id TEXT);
    CREATE TABLE board_outbox (seq INTEGER PRIMARY KEY, command_id TEXT, card_id TEXT, body_json TEXT, created_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, last_error TEXT);
    CREATE TABLE board_note_outbox (note_id TEXT);
    CREATE TABLE board_plan (project_id TEXT PRIMARY KEY, rev INTEGER NOT NULL, plan_json TEXT, send_json TEXT, updated_at INTEGER NOT NULL, member_id TEXT);
    CREATE TABLE board_accept (card_id TEXT PRIMARY KEY, project_id TEXT, content_hash TEXT, workflow_source TEXT, workflow_hash TEXT, mode TEXT, accepted_at INTEGER, station_epoch TEXT, station_seq INTEGER, pr_target TEXT, pr_head TEXT);
    ALTER TABLE sessions ADD COLUMN workspace_pin_json TEXT; ALTER TABLE sessions ADD COLUMN pause_reason TEXT;`);
  for (const body of queued) env.db.prepare('INSERT INTO board_outbox (command_id, card_id, body_json, created_at) VALUES (?, ?, ?, 1)').run(newId(), ID, body);
  const stop = registerBoardHandlers(env.router, {
    key: keys, projects: { linked: () => [], link: () => false, ...projects }, workflow, sessions, pr, settings: { get: () => (reads++, settings), write, onEdited: (f) => void (edited = f) },
  });
  cleanups.push(() => env.close(), stop);
  const edit = (p: Partial<BoardSettings>): void => (write(p), edited());
  const until = (connection: string) => vi.waitFor(async () => expect((await env.call('board.status', {})).connection).toBe(connection), { timeout: 10_000 });
  const changes = () => env.events.map((e) => [(e.payload as { change: string }).change, e.actor]);
  /** Việc đã nhận và lần giữ thẻ của trạm đang nối. */
  const remember = (): void => env.db.exec(`INSERT INTO board_accept (card_id) VALUES ('${ID}'); INSERT INTO board_link (claim_token, card_id) VALUES ('${ID}', '${ID}'); INSERT INTO board_note_outbox (note_id) VALUES ('${ID}');`);
  const remembered = () => env.db.prepare('SELECT card_id FROM board_accept UNION ALL SELECT card_id FROM board_link UNION ALL SELECT note_id FROM board_note_outbox').all().length;
  return { env, stop, remember, remembered, keys, until, changes, edit, settings: () => settings, /** Số lần code đọc cài đặt tới giờ. */ reads: () => reads };
}
export const reason = async (e: ReturnType<typeof engine>, ...call: Parameters<KernelEnv['callError']>) => (await e.env.callError(...call)).reason;

/** Session đã làm thẻ trên máy này. `pr`: link PR; `local` = xong mà không tạo được PR; `null` = chưa tới bước tạo PR. */
export function madeSession(db: KernelEnv['db'], s: { id: string; projectId: string; cardId: string; pr: string | null; worktree?: boolean }): void {
  const steps = JSON.stringify({ workflow: { steps: [{ id: 'pr', uses: 'git.pr' }] } });
  db.prepare("INSERT OR IGNORE INTO projects (id, name, path, created_at) VALUES (?, 'p', 'p', 1)").run(s.projectId);
  db.prepare("INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('co-pr', ?, 1)").run(steps);
  db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, workspace_pin_json, created_at, updated_at)
    VALUES (?, (SELECT coalesce(max(seq), 0) + 1 FROM sessions), ?, 'co-pr', 't', '{}', 'done', ?, 1, 1)`).run(s.id, s.projectId, s.worktree === false ? null : '{}');
  const out = s.pr === 'local' ? { kind: 'local', pushedSha: 'a'.repeat(40) } : { kind: 'pr', url: s.pr, pushedSha: 'a'.repeat(40) };
  if (s.pr !== null) db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', 1, 1, 'passed', ?)").run(`run-${s.id}`, s.id, JSON.stringify(out));
  db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at, closed_at) VALUES (?, ?, ?, ?, 1, 1, 1)').run(`token-${s.id}`, s.id, s.projectId, s.cardId);
}
