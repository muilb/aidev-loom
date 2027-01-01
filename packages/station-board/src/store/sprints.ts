// Đọc, ghi dòng `sprints`. DB tự chặn sprint mở thứ hai của một project (`sprints_one_open`).
import type { Db } from '@aidev/adapter-store';
import { STATION_LIMITS, type Card, type Sprint } from '@aidev/contracts';

const SELECT = 'SELECT id, project_id AS projectId, name, goal, starts_on AS startsOn, ends_on AS endsOn, state FROM sprints';

export const readSprint = (db: Db, id: string): Sprint | undefined => db.prepare(`${SELECT} WHERE id = ?`).get<Sprint>(id);

export const readOpenSprint = (db: Db, projectId: string): Sprint | undefined =>
  db.prepare(`${SELECT} WHERE project_id = ? AND state = 'open'`).get<Sprint>(projectId);

/** Sprint của project, mới nhất trước. */
export const readSprints = (db: Db, projectId: string): Sprint[] =>
  db.prepare(`${SELECT} WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`).all<Sprint>(projectId, STATION_LIMITS.sprints);

export function insertSprint(db: Db, s: Sprint, at: number): void {
  db.prepare('INSERT INTO sprints (id, project_id, name, goal, starts_on, ends_on, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(s.id, s.projectId, s.name, s.goal, s.startsOn, s.endsOn, s.state, at);
}

export function markSprintClosed(db: Db, id: string, at: number): void {
  db.prepare("UPDATE sprints SET state = 'closed', closed_at = ? WHERE id = ?").run(at, id);
}

/** Thẻ của sprint chưa tới trạng thái cuối. */
export function readUnfinished(db: Db, sprintId: string): Pick<Card, 'id' | 'state'>[] {
  return db.prepare("SELECT id, state FROM cards WHERE sprint_id = ? AND state NOT IN ('done', 'cancelled')").all<Pick<Card, 'id' | 'state'>>(sprintId);
}
