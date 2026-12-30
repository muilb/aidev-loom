// Kho góp ý trên PR (F10 R11–R13; 02 §10.1; T-10-36): `pr_watch` giữ lần đọc gần nhất của từng PR, `pr_feedback_given` giữ góp ý đã
// giao. Mọi chữ lấy từ GitHub được che secret ở đây, ngay trước khi ghi, dù bộ đọc đã che hay chưa (INV-12).
import { createHash } from 'node:crypto';
import {
  type Db, isNewFeedback, PR_FEEDBACK_LIMITS, PR_NEW_REASONS, PR_READ_ERRORS, type PrFeedbackEntry, type PrFeedbackItem, type PrFeedbackTarget, prFeedbackHashInput, type PrForeignCommits, PrForeignCommitsSchema, type PrReadError, type PrReading,
  PrReadingSchema, redactSecrets,
} from '@aidev/contracts';

/** PR do bước `git.pr` của session trên máy này tạo; `sessionId`: session đẩy gần nhất. */
export interface PrRef {
  prUrl: string;
  projectId: string;
  sessionId: string;
}
/** Một lần đọc được PR. */
export interface PrSnapshot {
  reading: PrReading;
  /** null = không có commit của người khác. */
  foreign: PrForeignCommits | null;
  /** Điều kiện của R8b mà lịch sử commit không đạt; null = nối tiếp được. */
  newPrReason: PrFeedbackTarget['newPrReason'];
}
export interface PrWatch extends PrRef, Omit<PrSnapshot, 'reading'> {
  /** null = chưa đọc được lần nào. */
  reading: PrReading | null;
  readAt: number | null;
  nextReadAt: number | null;
  /** Lý do lần đọc gần nhất không được; bản đã đọc vẫn còn. */
  error: PrReadError | null;
}
/** Lần giao gần nhất của một góp ý. */
export interface PrGiven {
  sessionId: string;
  contentHash: string;
}

const hashOf = (i: Pick<PrFeedbackItem, 'body' | 'at'>): string => createHash('sha256').update(prFeedbackHashInput(i), 'utf8').digest('hex');
/** Chữ thay secret có thể dài hơn chữ gốc vài ký tự. */
const clean = (text: string, max: number): string => redactSecrets(text).slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

function cleanItem(i: PrFeedbackItem): PrFeedbackItem {
  const at = i.at && { ...i.at, path: clean(i.at.path, 4096), diffHunk: clean(i.at.diffHunk, PR_FEEDBACK_LIMITS.diffHunk) };
  const item = { ...i, author: clean(i.author, 200), body: clean(i.body, PR_FEEDBACK_LIMITS.body), ...(at && { at }) };
  return { ...item, contentHash: hashOf(item) };
}
const cleanForeign = (f: PrForeignCommits): PrForeignCommits => ({
  ...f,
  authors: f.authors.map((a) => ({ ...a, name: clean(a.name, 200) })),
  files: f.files.map((x) => ({ ...x, path: clean(x.path, 4096) })),
});

/** Ký tự góp ý lưu cho một PR; vượt thì bỏ mục cũ nhất trước. */
export const SNAPSHOT_MAX = 2_000_000;
function withinCap(items: readonly PrFeedbackItem[]): PrFeedbackItem[] {
  let left = SNAPSHOT_MAX;
  const kept = new Set<PrFeedbackItem>();
  for (const i of [...items].sort((a, b) => b.createdAt - a.createdAt)) {
    left -= JSON.stringify(i).length;
    if (left < 0) break;
    kept.add(i);
  }
  return items.filter((i) => kept.has(i));
}

/** Phần Bảng việc cần, lưu sẵn thành cột. `state` null = chưa đọc được lần nào. */
export interface PrBrief {
  state: PrReading['state'] | null;
  changedAt: number | null;
  approved: number;
  changesRequested: number;
  newCount: number;
}

interface Row {
  prUrl: string;
  projectId: string;
  sessionId: string;
  snapshot: string | null;
  readAt: number | null;
  nextReadAt: number | null;
  error: string | null;
}
const FIELDS = `pr_url AS prUrl, project_id AS projectId, session_id AS sessionId, snapshot_json AS snapshot, read_at AS readAt, next_read_at AS nextReadAt, error`;

const UNREAD = { reading: null, foreign: null, newPrReason: null } as const;
/** Chuỗi JSON đã lưu; hỏng thì coi như không có. Nơi gọi kiểm dạng bằng schema trước khi dùng. */
export function savedJson(json: string | null | undefined): unknown {
  try {
    return JSON.parse(json ?? 'null');
  } catch {
    return null;
  }
}
/** Bản ghi hỏng, hoặc do bản app khác ghi: coi như chưa đọc, lần đọc sau ghi lại. */
function snapshotOf(json: string | null): Pick<PrWatch, keyof PrSnapshot> {
  const raw = savedJson(json) as Partial<Record<keyof PrSnapshot, unknown>> | null;
  const reading = PrReadingSchema.safeParse(raw?.reading).data;
  return reading === undefined ? UNREAD : { reading, foreign: PrForeignCommitsSchema.safeParse(raw?.foreign).data ?? null, newPrReason: PR_NEW_REASONS.find((r) => r === raw?.newPrReason) ?? null };
}

function toWatch({ snapshot, error, ...row }: Row): PrWatch {
  const read = snapshotOf(snapshot);
  return { ...row, ...read, readAt: read.reading ? row.readAt : null, error: PR_READ_ERRORS.find((e) => e === error) ?? null };
}

/** Đọc PR và góp ý, đếm góp ý mới. */
function createReads(db: Db) {
  function get(prUrl: string): PrWatch | null {
    const row = db.prepare(`SELECT ${FIELDS} FROM pr_watch WHERE pr_url = ?`).get<Row>(prUrl);
    return row ? toWatch(row) : null;
  }
  /** Theo mã góp ý, lần giao sau thay lần trước. */
  function given(prUrl: string): Map<string, PrGiven> {
    const rows = db.prepare("SELECT remote_id AS id, session_id AS sessionId, content_hash AS contentHash FROM pr_feedback_given WHERE pr_url = ? AND remote_id <> '' ORDER BY rowid")
      .all<PrGiven & { id: string }>(prUrl);
    return new Map(rows.map(({ id, ...g }) => [id, g]));
  }
  function entries(prUrl: string, reading: PrReading | null): PrFeedbackEntry[] {
    const last = given(prUrl);
    return (reading?.items ?? []).map((item) => {
      const g = last.get(item.id);
      return { item, given: g ? { sessionId: g.sessionId, changed: g.contentHash !== item.contentHash } : null };
    });
  }
  /** Gọi sau mỗi lần góp ý đã đọc hoặc đã giao đổi. PR đã gộp hay đã đóng thì không còn gì để giao. */
  function recount(prUrl: string, reading = get(prUrl)?.reading ?? null): void {
    const count = reading?.state === 'open' ? entries(prUrl, reading).filter(isNewFeedback).length : 0;
    db.prepare('UPDATE pr_watch SET new_count = ? WHERE pr_url = ?').run(count, prUrl);
  }
  return { get, given, entries, recount };
}

export function createPrStore({ db, now }: { db: Db; now: () => number }) {
  const { recount, ...reads } = createReads(db);
  return {
    ...reads,
    /** null = PR chưa có trong lịch đọc. Không đọc `snapshot_json`. */
    brief(prUrl: string): PrBrief | null {
      const row = db.prepare('SELECT state, changed_at AS changedAt, approved, changes_requested AS changesRequested, new_count AS newCount FROM pr_watch WHERE pr_url = ?')
        .get<Omit<PrBrief, 'state'> & { state: PrReading['state'] | 'unknown' }>(prUrl);
      return row ? { ...row, state: row.state === 'unknown' ? null : row.state } : null;
    },
    /** Đưa PR vào lịch, đọc từ `at`; PR đã có thì chỉ dời giờ đọc và đổi session đẩy gần nhất. */
    track(ref: PrRef, at: number): void {
      db.prepare(`INSERT INTO pr_watch (pr_url, project_id, session_id, next_read_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (pr_url) DO UPDATE SET session_id = excluded.session_id, next_read_at = excluded.next_read_at`).run(ref.prUrl, ref.projectId, ref.sessionId, at);
    },
    /** PR tới giờ đọc, chờ lâu nhất đứng trước. */
    due: (at: number): PrRef[] =>
      db.prepare('SELECT pr_url AS prUrl, project_id AS projectId, session_id AS sessionId FROM pr_watch WHERE next_read_at <= ? ORDER BY next_read_at').all<PrRef>(at),
    /** Đọc được: thay cả lần đọc trước. */
    saveReading(ref: PrRef, read: PrSnapshot, nextReadAt: number | null): void {
      const items = withinCap(read.reading.items.map(cleanItem));
      const hasOlder = read.reading.hasOlder || items.length < read.reading.items.length;
      const reading: PrReading = { ...read.reading, branch: clean(read.reading.branch, 255), items, hasOlder };
      const snapshot = JSON.stringify({ reading, foreign: read.foreign && cleanForeign(read.foreign), newPrReason: read.newPrReason });
      db.prepare(`INSERT INTO pr_watch (pr_url, project_id, session_id, state, snapshot_json, head_sha, changed_at, approved, changes_requested, read_at, next_read_at, error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT (pr_url) DO UPDATE SET project_id = excluded.project_id, session_id = excluded.session_id, state = excluded.state, snapshot_json = excluded.snapshot_json,
          head_sha = excluded.head_sha, changed_at = excluded.changed_at, approved = excluded.approved, changes_requested = excluded.changes_requested, read_at = excluded.read_at, next_read_at = excluded.next_read_at, error = NULL`)
        .run(ref.prUrl, ref.projectId, ref.sessionId, reading.state, snapshot, reading.headSha, reading.changedAt, reading.approved, reading.changesRequested, now(), nextReadAt);
      recount(ref.prUrl, reading);
    },
    /** Không đọc được: giữ bản đã đọc và giờ của nó, chỉ ghi lý do và giờ thử lại (R12). */
    saveError(ref: PrRef, error: PrReadError, nextReadAt: number | null): void {
      db.prepare(`INSERT INTO pr_watch (pr_url, project_id, session_id, next_read_at, error) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (pr_url) DO UPDATE SET project_id = excluded.project_id, session_id = excluded.session_id, next_read_at = excluded.next_read_at, error = excluded.error`)
        .run(ref.prUrl, ref.projectId, ref.sessionId, nextReadAt, error);
    },
    /**
     * Ghi góp ý đã giao cho `sessionId`; không có góp ý nào thì vẫn ghi một dòng để biết đó là session sửa theo góp ý. Gọi trong
     * transaction của bên gọi.
     */
    give(sessionId: string, prUrl: string, items: readonly Pick<PrFeedbackItem, 'id' | 'contentHash'>[]): void {
      const add = db.prepare('INSERT INTO pr_feedback_given (session_id, pr_url, remote_id, content_hash) VALUES (?, ?, ?, ?)');
      for (const i of items.length > 0 ? items : [{ id: '', contentHash: '' }]) add.run(sessionId, prUrl, i.id, i.contentHash);
      recount(prUrl);
    },
    /** Các session đã giao để sửa theo góp ý của PR này (vắng = của mọi PR), giao sau đứng trước. */
    fixSessions: (prUrl: string | null = null): string[] =>
      db.prepare('SELECT session_id AS id FROM pr_feedback_given WHERE pr_url = coalesce(?, pr_url) GROUP BY session_id ORDER BY max(rowid) DESC').all<{ id: string }>(prUrl).map((r) => r.id),
    /** PR mà session này được giao để sửa; null = không phải session sửa theo góp ý. */
    fixOf: (sessionId: string): string | null =>
      db.prepare('SELECT pr_url AS url FROM pr_feedback_given WHERE session_id = ? LIMIT 1').get<{ url: string }>(sessionId)?.url ?? null,
    /** `sessionId` có phải session sửa theo góp ý không. */
    isFix: (sessionId: string): boolean => db.prepare('SELECT 1 FROM pr_feedback_given WHERE session_id = ?').get(sessionId) !== undefined,
    /** Dọn dữ liệu của một session (F13 R9); engine gọi khi dọn session hết hạn (T-10-37). */
    forget(sessionId: string): void {
      db.prepare('DELETE FROM pr_watch WHERE session_id = ?').run(sessionId);
      const prs = db.prepare('SELECT DISTINCT pr_url AS url FROM pr_feedback_given WHERE session_id = ?').all<{ url: string }>(sessionId);
      db.prepare('DELETE FROM pr_feedback_given WHERE session_id = ?').run(sessionId);
      for (const { url } of prs) recount(url);
    },
  };
}
export type PrStore = ReturnType<typeof createPrStore>;
