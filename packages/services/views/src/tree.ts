// @aidev/service-views (tree) — `session.tree` (F01 R1, R4, R7, R9, R11) + `session.rename / pin / archive` (F01 R8).
// Lọc phía engine; ≤ 50 gốc mỗi thư mục mỗi trang (AC-01-05, INV-11). Chat nằm ở mục Chats (R2), không có trong cây.
import {
  ApiFailure, apiError, CHAT_WORKFLOW_ID, needsUser, TREE_PAGE_ROOTS,
  type ApiOutput, type PauseReason, type QueueReason, type SessionDetail, type SessionFailReason, type SessionNode, type SessionState, type TreeFilter, type WaitingFor,
} from '@aidev/contracts';
import { branchOf, failInfo, type KernelRouter, type KernelServices } from '@aidev/kernel';
import { createProjectStore, healthOf } from '@aidev/service-project';
import { registerAuditViewHandlers } from './audit-list.ts';
import { registerMemoryUsageViewHandlers } from './memory-usage.ts';
import { registerGitConfigFailureHandlers } from './git-config-failure.ts';
import { registerStepsViewHandlers } from './steps.ts';
import { registerUsageReportHandlers } from './usage-report.ts';
import { registerChecksViewHandlers, type CheckOutputPort } from './checks.ts';
import { registerDiffViewHandlers, type DiffViewDeps } from './diff.ts';
import { BRANCH_SQL, completeNodes } from './tree-links.ts';

/** Dòng session đủ cho cây. Tiêu đề / id workflow đọc từ snapshot: `workflow_json` = canonical(`{workflow, source, isolationLevel}`). */
interface Row {
  id: string;
  seq: number;
  projectId: string | null;
  parentId: string | null;
  title: string;
  request: string | null;
  state: SessionState;
  stateReason: SessionFailReason | null;
  resumable: number;
  pauseReason: PauseReason | null;
  waitingFor: WaitingFor | null;
  pinned: number;
  archived: number;
  updatedAt: number;
  workflowId: string | null;
  workflowTitle: string | null;
  branch: unknown;
}

const ROWS_SQL = `SELECT s.id, s.seq, s.project_id AS projectId, s.parent_id AS parentId, s.title, s.request, s.state,
  s.state_reason AS stateReason, s.resumable, s.pause_reason AS pauseReason, s.waiting_for AS waitingFor, s.pinned, s.archived, s.updated_at AS updatedAt,
  json_extract(w.workflow_json, '$.workflow.id') AS workflowId, json_extract(w.workflow_json, '$.workflow.title') AS workflowTitle,
  ${BRANCH_SQL}
FROM sessions s JOIN workflow_snapshots w ON w.hash = s.workflow_snapshot`;

const wfId = (r: Row) => r.workflowId ?? 'unknown';
const isChat = (r: Row) => wfId(r) === CHAT_WORKFLOW_ID;
const needsMe = (r: Row) => needsUser({ state: r.state, waitingFor: r.waitingFor, workflowId: wfId(r) });

/** Bộ lọc R7 áp cho từng session; `archived` chỉ hiện ở bộ lọc "Đã lưu trữ". */
export function matchesFilter(r: Pick<Row, 'state' | 'waitingFor' | 'archived' | 'workflowId'>, filter: TreeFilter): boolean {
  const row = r as Row;
  if (filter === 'archived') return r.archived === 1;
  if (r.archived === 1) return false;
  if (filter === 'needs_me') return needsMe(row);
  if (filter === 'running') return r.state === 'running' || r.state === 'queued';
  if (filter === 'failed') return r.state === 'failed';
  return true;
}

/** Tìm không phân biệt hoa thường / dấu (tiếng Việt, tiếng Nhật full-width) theo tiêu đề / yêu cầu / tên workflow (R7). */
export function normalizeText(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

function matchesQuery(r: Row, q: string | null): boolean {
  if (!q) return true;
  return [r.title, r.request ?? '', r.workflowTitle ?? ''].some((t) => normalizeText(t).includes(q));
}

/**
 * Con hiện dưới cha (AC-01-04): không lọc → mọi con; có lọc / từ khoá → chỉ con khớp, cha vẫn hiện để giữ ngữ cảnh.
 * `childCount` và chấm cam phụ vẫn tính trên đủ con (AC-01-03).
 */
export function visibleChildren<T>(children: readonly T[], hit: (r: T) => boolean, filtered: boolean): T[] {
  return filtered ? children.filter(hit) : [...children];
}

function toNode(r: Row, children: Row[], shown: Row[] = children): SessionNode {
  const base = {
    id: r.id,
    seq: r.seq,
    title: r.title,
    workflowId: wfId(r),
    workflowTitle: r.workflowTitle ?? wfId(r),
    state: r.state,
    ...failInfo(r),
    // Banner "Tiếp tục tất cả" (F16 R20) đọc từ cây, không gọi `session.get` từng session.
    pauseReason: r.pauseReason,
    waitingFor: r.waitingFor,
    // DB không có: điền sau từ module session (`completeNodes`).
    queueReason: null,
    childCount: children.length,
    needsYouDescendant: children.some(needsMe),
    pinned: r.pinned === 1,
    archived: r.archived === 1,
    updatedAt: r.updatedAt,
    branch: branchOf(r.branch),
    // Điền sau bằng một truy vấn cho cả trang (`completeNodes`, T-01-09).
    prUrl: null,
  };
  return shown.length > 0 ? { ...base, children: shown.map((c) => toNode(c, [])) } : base;
}

/** Ghim lên đầu (R9), rồi `updatedAt` giảm dần (R4); hoà → id giảm dần (ổn định cho cursor). */
function compareRoots(a: Row, b: Row): number {
  return b.pinned - a.pinned || b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

interface CursorKey { p: number; u: number; i: string }

export function encodeCursor(r: Pick<Row, 'pinned' | 'updatedAt' | 'id'>): string {
  return Buffer.from(JSON.stringify({ p: r.pinned, u: r.updatedAt, i: r.id }), 'utf8').toString('base64url');
}

function decodeCursor(c: string): CursorKey {
  try {
    const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as Partial<CursorKey>;
    if (typeof v.p === 'number' && typeof v.u === 'number' && typeof v.i === 'string') return { p: v.p, u: v.u, i: v.i };
  } catch {
    // rơi xuống lỗi bên dưới
  }
  throw new ApiFailure(apiError('invalid_input', 'Cursor không hợp lệ', { reason: 'cursor' }));
}

/** Một trang ≤ 50 gốc sau `cursor` (keyset: thêm session mới không làm lệch trang). */
function page(roots: Row[], cursor: string | undefined): { page: Row[]; nextCursor: string | null } {
  let rest = roots;
  if (cursor) {
    const k = decodeCursor(cursor);
    const key = { pinned: k.p, updatedAt: k.u, id: k.i } as Row;
    rest = roots.filter((r) => compareRoots(key, r) < 0);
  }
  const out = rest.slice(0, TREE_PAGE_ROOTS);
  const last = out.at(-1);
  return { page: out, nextCursor: rest.length > TREE_PAGE_ROOTS && last ? encodeCursor(last) : null };
}

type TreeInput = { filter: TreeFilter; query?: string | undefined; projectId?: string | null | undefined; cursor?: string | undefined };

export function sessionTree(services: Pick<KernelServices, 'db'>, input: TreeInput, sessions?: Pick<SessionPort, 'queueReason'>): ApiOutput<'session.tree'> {
  const tree = buildTree(services, input);
  completeNodes(services, [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)], sessions?.queueReason);
  return tree;
}

function buildTree(services: Pick<KernelServices, 'db'>, input: TreeInput): ApiOutput<'session.tree'> {
  const rows = services.db.prepare(ROWS_SQL).all<Row>();
  const q = input.query?.trim() ? normalizeText(input.query.trim()) : null;
  const children = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.parentId === null) continue;
    const list = children.get(r.parentId) ?? [];
    list.push(r);
    children.set(r.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.seq - b.seq);
  // Gốc hiện khi chính nó hoặc một con khớp bộ lọc + từ khoá.
  const hit = (r: Row) => matchesFilter(r, input.filter) && matchesQuery(r, q);
  const visible = rows.filter((r) => r.parentId === null && !isChat(r) && (hit(r) || (children.get(r.id) ?? []).some(hit)));

  const store = createProjectStore(services.db);
  const active = store.active();
  const activeIds = new Set(active.map((p) => p.id));
  // Session của project đã gỡ (F12 R4) vẫn xem được: nằm cùng nhóm không thuộc project.
  const folderOf = (r: Row) => (r.projectId !== null && activeIds.has(r.projectId) ? r.projectId : null);
  // Hỏi một thư mục → đếm chat của thư mục đó (mục Chats của cửa sổ project, F16 R24).
  const inFolder = (r: Row) => input.projectId === undefined || folderOf(r) === input.projectId;
  const chats = rows.filter((r) => r.parentId === null && isChat(r) && inFolder(r) && matchesFilter(r, input.filter) && matchesQuery(r, q)).length;
  const byFolder = new Map<string | null, Row[]>();
  for (const r of visible) {
    const k = folderOf(r);
    const list = byFolder.get(k) ?? [];
    list.push(r);
    byFolder.set(k, list);
  }
  const filtered = input.filter !== 'all' || q !== null;
  const nodes = (list: Row[], cursor?: string) => {
    const p = page([...list].sort(compareRoots), cursor);
    const node = (r: Row) => {
      const kids = children.get(r.id) ?? [];
      return toNode(r, kids, visibleChildren(kids, hit, filtered));
    };
    return { roots: p.page.map(node), nextCursor: p.nextCursor };
  };

  const folders = [...active].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const project = (p: (typeof folders)[number], cursor?: string) => ({
    project: { id: p.id, name: p.name, path: p.path },
    health: healthOf(p),
    ...nodes(byFolder.get(p.id) ?? [], cursor),
  });

  // "Xem thêm" của một thư mục (projectId có trong input, kể cả null = nhóm không thuộc project).
  if (input.projectId !== undefined) {
    if (input.projectId === null) return { chats, loose: nodes(byFolder.get(null) ?? [], input.cursor), projects: [] };
    const p = folders.find((f) => f.id === input.projectId);
    if (!p) throw new ApiFailure(apiError('not_found', 'Không có project', { reason: 'project_not_found' }));
    return { chats, loose: { roots: [], nextCursor: null }, projects: [project(p, input.cursor)] };
  }
  if (input.cursor !== undefined) throw new ApiFailure(apiError('invalid_input', 'cursor cần projectId', { reason: 'cursor' }));
  return {
    chats,
    loose: nodes(byFolder.get(null) ?? []),
    // Không lọc: mọi thư mục (cả thư mục rỗng). Có lọc / tìm: chỉ thư mục có kết quả.
    projects: folders.filter((p) => !filtered || byFolder.has(p.id)).slice(0, 500).map((p) => project(p)),
  };
}

/** Phần do module session của luồng A cung cấp (T-04-08 / T-04-13). */
export interface SessionPort {
  /** `session.get` của luồng A. */
  detail(sessionId: string): SessionDetail | undefined;
  /** `session.cancel` của luồng A: trả khi session đã ở trạng thái kết thúc. */
  cancel(sessionId: string): Promise<void>;
  /** Lý do chờ hiện tại, cùng nguồn với `session.get` và topic `sessions`; null = không chờ. */
  queueReason(sessionId: string): QueueReason | null;
}

export interface TreeViewDeps {
  /** Vắng = chưa nối module session → `rename / pin / archive` không được đăng ký (`unsupported` `not_implemented`). */
  sessions?: SessionPort;
  /** Port diff + glob của policy (T-03-12 nối). Vắng → `session.diff` không được đăng ký (`unsupported` `not_implemented`). */
  diff?: DiffViewDeps;
  /** Đuôi output của check (T-03-12 nối). Vắng → `session.checks` vẫn trả kết quả, `outputTail: null`. */
  checkOutput?: CheckOutputPort;
}

const ACTIVE: readonly SessionState[] = ['queued', 'running', 'waiting', 'paused'];

function upsertEvent(services: Pick<KernelServices, 'db'>, sessionId: string, sessions: SessionPort): SessionNode | null {
  const r = services.db.prepare(`${ROWS_SQL} WHERE s.id = ?`).get<Row>(sessionId);
  if (!r) return null;
  const kids = services.db.prepare(`${ROWS_SQL} WHERE s.parent_id = ? ORDER BY s.seq`).all<Row>(sessionId);
  const node = toNode(r, kids);
  completeNodes(services, [node], sessions.queueReason);
  return node;
}

export function registerTreeViewHandlers(router: KernelRouter, deps: TreeViewDeps = {}): void {
  const { services } = router;
  router.handle('session.tree', (input) => sessionTree(services, input, deps.sessions));
  // Dải bước màn session (F03 R2, T-03-09): đăng ký cùng read model session, engine-host không phải nối thêm.
  registerStepsViewHandlers(router);
  registerGitConfigFailureHandlers(router);
  registerMemoryUsageViewHandlers(router);
  // Màn Audit (F13 R5, T-13-05): read model chỉ đọc `events`, đăng ký cùng chỗ để engine-host không phải nối thêm.
  registerAuditViewHandlers(router);
  // Báo cáo usage (F13 R7, T-13-08/09): đọc `agent_turns`, `decisions`, `memory_usage`.
  registerUsageReportHandlers(router);
  // Tab Kiểm tra / thẻ duyệt (F03 R6, T-03-10): chỉ cần DB; đuôi output qua port tuỳ chọn.
  registerChecksViewHandlers(router, deps.checkOutput);
  if (deps.diff) registerDiffViewHandlers(router, deps.diff);
  // Chưa nối module session: không đăng ký → router trả `unsupported` reason `not_implemented` (giữ đúng hành vi
  // engine-host đang kiểm cho `session.rename`).
  const p = deps.sessions;
  if (!p) return;

  const exists = (id: string) => {
    const row = services.db.prepare('SELECT state, project_id AS projectId, parent_id AS parentId FROM sessions WHERE id = ?')
      .get<{ state: SessionState; projectId: string | null; parentId: string | null }>(id);
    if (!row) throw new ApiFailure(apiError('not_found', 'Không có session', { reason: 'session_not_found' }));
    return row;
  };
  /** Ghi cột hiển thị rồi đẩy `sessions` (R12) và trả `session.get` của luồng A. */
  const update = (id: string, set: 'title = ?' | 'pinned = ?' | 'archived = 0, archived_at = NULL' | 'archived = 1, archived_at = COALESCE(archived_at, ?)', ...values: (string | number)[]) => {
    const row = exists(id);
    services.db.tx(() => services.db.prepare(`UPDATE sessions SET ${set} WHERE id = ?`).run(...values, id));
    const node = upsertEvent(services, id, p);
    if (node) router.publish('sessions', [{ type: 'session_upsert', projectId: row.projectId, parentId: row.parentId, node }]);
    const session = p.detail(id);
    if (!session) throw new ApiFailure(apiError('not_found', 'Không có session', { reason: 'session_not_found' }));
    return { session };
  };

  router.handle('session.rename', ({ sessionId, title }) => update(sessionId, 'title = ?', title));
  router.handle('session.pin', ({ sessionId, pinned }) => update(sessionId, 'pinned = ?', pinned ? 1 : 0));
  router.handle('session.archive', async ({ sessionId, archived }) => {
    // AC-01-06: lưu trữ session đang chạy = huỷ (luồng A) rồi lưu trữ, trong cùng một lệnh. UI đã hỏi xác nhận.
    if (archived && ACTIVE.includes(exists(sessionId).state)) await p.cancel(sessionId);
    // Lúc lưu trữ là mốc tính hạn dọn đính kèm của chat (F18 R19).
    return archived ? update(sessionId, 'archived = 1, archived_at = COALESCE(archived_at, ?)', services.now()) : update(sessionId, 'archived = 0, archived_at = NULL');
  });
}
