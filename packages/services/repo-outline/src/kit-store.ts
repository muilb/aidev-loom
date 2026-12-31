// Bảng `workflow_kits` (F05 R14, AC-05-32; T-05-55): danh sách workflow AI đọc ra từ một kit, và việc đã làm tới đâu với từng mục. Nơi duy nhất
// ghi bảng này; không có nội dung file.
import type { KernelServices } from '@aidev/kernel';
import type { WorkflowKitProgress, WorkflowKitRef } from '@aidev/contracts';

/** `oid`: mã băm nội dung lúc bắt đầu, hay lúc người dùng chọn làm tiếp với bản mới. */
export interface KitFile { path: string; oid: string }
export interface KitRow { ref: WorkflowKitRef; files: KitFile[]; items: WorkflowKitProgress[] }

const AT = 'session_id = ? AND step_run_id = ? AND turn = ?';
const keyOf = ({ sessionId, stepRunId, turn }: WorkflowKitRef) => [sessionId, stepRunId, turn] as const;

export function createKitStore({ db, now }: Pick<KernelServices, 'db' | 'now'>) {
  return {
    /** Các danh sách của chat, cũ trước. */
    of: (sessionId: string): KitRow[] =>
      db.prepare('SELECT step_run_id AS stepRunId, turn, files_json AS files, items_json AS items FROM workflow_kits WHERE session_id = ? ORDER BY created_at, rowid')
        .all<{ stepRunId: string; turn: number; files: string; items: string }>(sessionId)
        .map(({ files, items, ...at }) => ({ ref: { sessionId, ...at }, files: JSON.parse(files) as KitFile[], items: JSON.parse(items) as WorkflowKitProgress[] })),
    /** Danh sách đã có thì giữ nguyên: mở lại chat không xoá việc đã làm. */
    add: (ref: WorkflowKitRef, files: readonly KitFile[], items: readonly WorkflowKitProgress[]): void =>
      void db.prepare('INSERT INTO workflow_kits (session_id, step_run_id, turn, files_json, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .run(...keyOf(ref), JSON.stringify(files), JSON.stringify(items), now(), now()),
    setItems: (ref: WorkflowKitRef, items: readonly WorkflowKitProgress[]): void =>
      void db.prepare(`UPDATE workflow_kits SET items_json = ?, updated_at = ? WHERE ${AT}`).run(JSON.stringify(items), now(), ...keyOf(ref)),
    setFiles: (ref: WorkflowKitRef, files: readonly KitFile[]): void =>
      void db.prepare(`UPDATE workflow_kits SET files_json = ?, updated_at = ? WHERE ${AT}`).run(JSON.stringify(files), now(), ...keyOf(ref)),
    /** Chat này của project nào; `undefined` = không có chat. */
    projectOf: (sessionId: string): string | null | undefined =>
      db.prepare('SELECT project_id AS id FROM sessions WHERE id = ?').get<{ id: string | null }>(sessionId)?.id,
    /** Dọn cùng transcript của chat (F13 R9). Workflow đã lưu là file riêng, không đụng tới. */
    forget: (sessionId: string): void => void db.prepare('DELETE FROM workflow_kits WHERE session_id = ?').run(sessionId),
  };
}
export type KitStore = ReturnType<typeof createKitStore>;
