// Đọc, ghi dòng `cards`. Chỉ đổi giữa dòng DB và `Card` của contracts, không có luật.
import type { Db } from '@aidev/adapter-store';
import { STATION_LIMITS, type Card, type CardState } from '@aidev/contracts';

type CardRow = Omit<Card, 'criteria' | 'rework' | 'blocked'> & { criteriaJson: string; reworkJson: string; blockedReason: string | null };

const SELECT = `SELECT id, project_id AS projectId, number, title, request, criteria_json AS criteriaJson, workflow, size, mode,
  assignee_id AS assigneeId, state, sprint_id AS sprintId, position, blocked_reason AS blockedReason, pr_url AS prUrl,
  rework_json AS reworkJson, rev, created_at AS createdAt, updated_at AS updatedAt FROM cards`;

function toCard({ criteriaJson, reworkJson, blockedReason, ...row }: CardRow): Card {
  return {
    ...row,
    criteria: JSON.parse(criteriaJson) as Card['criteria'],
    rework: JSON.parse(reworkJson) as Card['rework'],
    blocked: blockedReason === null ? null : { reason: blockedReason },
  };
}

export function readCard(db: Db, id: string): Card | undefined {
  const row = db.prepare(`${SELECT} WHERE id = ?`).get<CardRow>(id);
  return row && toCard(row);
}

export const countCards = (db: Db, projectId: string): number =>
  db.prepare('SELECT COUNT(*) AS n FROM cards WHERE project_id = ?').get<{ n: number }>(projectId)?.n ?? 0;

/** Mọi thẻ của project. Quá trần (chỉ khi trần bị hạ sau này) thì bỏ thẻ đã xong hoặc huỷ từ lâu nhất trước. */
export function readProjectCards(db: Db, projectId: string): Card[] {
  return db.prepare(`${SELECT} WHERE project_id = ? ORDER BY state IN ('done', 'cancelled'), updated_at DESC LIMIT ?`)
    .all<CardRow>(projectId, STATION_LIMITS.cards).map(toCard);
}

/** Ghi trọn thẻ; đã có thì thay các cột đổi được. */
export function writeCard(db: Db, c: Card): void {
  db.prepare(`INSERT INTO cards (id, project_id, number, title, request, criteria_json, workflow, size, mode, assignee_id, state, sprint_id,
      position, blocked_reason, pr_url, rework_json, rev, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET title = excluded.title, request = excluded.request, criteria_json = excluded.criteria_json,
      workflow = excluded.workflow, size = excluded.size, mode = excluded.mode, assignee_id = excluded.assignee_id, state = excluded.state,
      sprint_id = excluded.sprint_id, position = excluded.position, blocked_reason = excluded.blocked_reason, pr_url = excluded.pr_url,
      rework_json = excluded.rework_json, rev = excluded.rev, updated_at = excluded.updated_at`)
    .run(
      c.id, c.projectId, c.number, c.title, c.request, JSON.stringify(c.criteria), c.workflow, c.size, c.mode, c.assigneeId, c.state, c.sprintId,
      c.position, c.blocked?.reason ?? null, c.prUrl, JSON.stringify(c.rework), c.rev, c.createdAt, c.updatedAt,
    );
}

export function nextCardNumber(db: Db, projectId: string): number {
  return db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM cards WHERE project_id = ?').get<{ n: number }>(projectId)?.n ?? 1;
}

export interface Slot {
  id: string;
  position: number;
}

/** Thẻ trong một cột, theo thứ tự hiện. */
export function readColumn(db: Db, projectId: string, state: CardState): Slot[] {
  return db.prepare('SELECT id, position FROM cards WHERE project_id = ? AND state = ? ORDER BY position, number').all<Slot>(projectId, state);
}

/** Đổi riêng thứ tự: không phải sửa nội dung nên không tăng số bản (R28). */
export function writePosition(db: Db, slot: Slot): void {
  db.prepare('UPDATE cards SET position = ? WHERE id = ?').run(slot.position, slot.id);
}
