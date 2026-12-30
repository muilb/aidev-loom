// Lịch sử thay đổi (R34) và bình luận. Bảng `changes` chỉ thêm được: trigger trong `schema.ts` chặn sửa và xoá.
import type { Db } from '@aidev/adapter-store';
import { STATION_LIMITS, type CardLog, type CardState } from '@aidev/contracts';

export interface Change {
  kind: 'project' | 'card' | 'sprint' | 'members' | 'comment';
  projectId: string;
  cardId?: string;
  sprintId?: string;
  action: string;
  fields?: readonly string[];
  moved?: { from: CardState; to: CardState };
  reason?: string;
}
export interface ChangeAuthor {
  memberId: string | null;
  deviceId: string | null;
}

export interface ChangedItem {
  seq: number;
  kind: Exclude<Change['kind'], 'project'>;
  cardId: string | null;
  sprintId: string | null;
}

/** Số thay đổi cuối của project; 0 = chưa có gì. */
export function lastSeq(db: Db, projectId: string): number {
  return db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM changes WHERE project_id = ?').get<{ n: number }>(projectId)?.n ?? 0;
}

/** Ghi một dòng lịch sử, trả số thứ tự của nó. Gọi trong cùng transaction với thay đổi. */
export function appendChange(db: Db, author: ChangeAuthor, at: number, c: Change): number {
  const seq = lastSeq(db, c.projectId) + 1;
  db.prepare(`INSERT INTO changes (project_id, seq, at, kind, card_id, sprint_id, member_id, device_id, action, fields_json, moved_from, moved_to, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      c.projectId, seq, at, c.kind, c.cardId ?? null, c.sprintId ?? null, author.memberId, author.deviceId, c.action, JSON.stringify(c.fields ?? []),
      c.moved?.from ?? null, c.moved?.to ?? null, c.reason ?? null,
    );
  return seq;
}

/** Thứ đã đổi sau số `after`, mỗi thẻ hay sprint một dòng với số mới nhất: dòng gửi đi mang trọn bản mới, nên các lần đổi trước là thừa. */
export function readChangedSince(db: Db, projectId: string, after: number): ChangedItem[] {
  return db.prepare(`SELECT MAX(seq) AS seq, kind, card_id AS cardId, sprint_id AS sprintId FROM changes
      WHERE project_id = ? AND seq > ? AND kind <> 'project' GROUP BY kind, card_id, sprint_id ORDER BY 1`).all<ChangedItem>(projectId, after);
}

export function insertComment(db: Db, c: Omit<CardLog['comments'][number], 'fromStaleClaim'>, fromStaleClaim = false): void {
  db.prepare('INSERT INTO comments (id, card_id, member_id, at, text, from_stale_claim) VALUES (?, ?, ?, ?, ?, ?)')
    .run(c.id, c.cardId, c.memberId, c.at, c.text, fromStaleClaim ? 1 : 0);
}

/** Người này đã có bình luận y hệt, ghi từ một mã giữ cũ, trên thẻ. */
export function staleCommentExists(db: Db, c: Pick<CardLog['comments'][number], 'cardId' | 'memberId' | 'text'>): boolean {
  return db.prepare('SELECT 1 FROM comments WHERE card_id = ? AND member_id = ? AND text = ? AND from_stale_claim = 1').get(c.cardId, c.memberId, c.text) !== undefined;
}

type CommentRow = Omit<CardLog['comments'][number], 'fromStaleClaim'> & { stale: number };
type HistoryRow = Omit<CardLog['history'][number], 'fields' | 'moved'> & { fieldsJson: string; movedFrom: CardState | null; movedTo: CardState | null };

/**
 * Bình luận và lịch sử mới nhất của một thẻ, xếp cũ trước mới sau. Có `historyAfter`: không kèm bình luận, lịch sử là các dòng ngay sau
 * số đó, để app đọc tiếp từng trang mà không hổng dòng nào.
 */
export function readCardLog(db: Db, cardId: string, historyAfter?: number): CardLog {
  const paged = historyAfter !== undefined;
  const comments = paged ? [] : db
    .prepare(`SELECT id, card_id AS cardId, member_id AS memberId, at, text, from_stale_claim AS stale FROM comments
              WHERE card_id = ? ORDER BY rowid DESC LIMIT ?`)
    .all<CommentRow>(cardId, STATION_LIMITS.cardLog);
  const history = db
    .prepare(`SELECT seq, at, member_id AS memberId, device_id AS deviceId, action, fields_json AS fieldsJson, moved_from AS movedFrom,
                moved_to AS movedTo, reason FROM changes WHERE card_id = ? AND seq > ? ORDER BY seq ${paged ? 'ASC' : 'DESC'} LIMIT ?`)
    .all<HistoryRow>(cardId, historyAfter ?? -1, STATION_LIMITS.cardLog);
  return {
    comments: comments.reverse().map(({ stale, ...c }) => ({ ...c, fromStaleClaim: stale === 1 })),
    history: (paged ? history : history.reverse()).map(({ fieldsJson, movedFrom, movedTo, ...h }) => ({
      ...h, fields: JSON.parse(fieldsJson) as string[], moved: movedFrom !== null && movedTo !== null ? { from: movedFrom, to: movedTo } : null,
    })),
  };
}
