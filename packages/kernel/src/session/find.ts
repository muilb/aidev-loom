// Tìm session cho bên ngoài lõi (F17 R15, R23): dịch vụ hỏi qua đây, không đọc thẳng bảng của lõi.
import type { Db } from '@aidev/contracts';
import { nodeLinks, PR_OUTPUT_SQL } from './git-view.ts';

/** Session của project tạo từ `since` trở đi, tạo trước đứng trước. Session không có yêu cầu thì bỏ qua. */
export function sessionsSince(db: Db, projectId: string, since: number): { id: string; request: string }[] {
  return db.prepare('SELECT id, request FROM sessions WHERE project_id = ? AND created_at >= ? AND request IS NOT NULL ORDER BY seq').all(projectId, since);
}

const withPr = (where: string): string => `SELECT id, ${PR_OUTPUT_SQL} AS out FROM sessions WHERE workspace_pin_json IS NOT NULL AND ${where} ORDER BY seq DESC`;
const prRows = (rows: { id: string; out: string | null }[]): { id: string; prUrl: string | null }[] =>
  rows.filter((r) => r.out !== null).map((r) => ({ id: r.id, prUrl: nodeLinks({ workspaceJson: null, prOutputJson: r.out }).prUrl }));

/** Trong `ids`: session có worktree riêng và đã xong bước tạo PR, tạo sau đứng trước. `prUrl` null = máy không tự tạo được PR. */
export function sessionsWithPr(db: Db, ids: readonly string[]): { id: string; prUrl: string | null }[] {
  return prRows(db.prepare(withPr('id IN (SELECT value FROM json_each(?))')).all(JSON.stringify(ids)));
}

/** Như {@link sessionsWithPr}, cho mọi session của project (F10 R11). */
export function prSessions(db: Db, projectId: string): { id: string; prUrl: string | null }[] {
  return prRows(db.prepare(withPr('project_id = ?')).all(projectId));
}
