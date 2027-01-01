// Bảng `memory_batches` và dòng `memory_commits` của nó (F15 R39, 02 §10.1): mỗi dòng là một lần chốt bài học.
import { MEMORY_NOTE_LIMITS, type MemoryLesson } from '@aidev/contracts';
import { type KernelServices, newId } from '@aidev/kernel';

export const DRAFT_KEEP_MS = 24 * 3_600_000;

/** `rev`: số bản của ghi nhớ gốc lúc dựng file. Chữ trên trạm sang bản khác thì commit đã có không còn đúng nữa (F15 R39). */
export type KeptLesson = MemoryLesson & { rev?: number };

export const idsOf = (l: MemoryLesson): string[] => [l.noteId, ...(l.merged ?? [])];

export interface Batch {
  id: string;
  baseSha: string;
  contentHash: string;
  lessons: readonly KeptLesson[];
  branch: string | null;
  prUrl: string | null;
  state: 'draft' | 'committed' | 'pushed' | 'failed';
  decidedBy: string | null;
  decidedAt: number | null;
  sprintId: string | null;
  createdAt: number;
}
export interface BatchCommit { sha: string; entryIds: string[] }

export function createBatchStore({ db, now }: Pick<KernelServices, 'db' | 'now'>) {
  return {
    get(projectId: string, id: string): Batch | undefined {
      const r = db.prepare(`SELECT id, base_sha AS baseSha, content_hash AS contentHash, note_ids_json AS lessons, branch, pr_url AS prUrl, state,
        decided_by AS decidedBy, decided_at AS decidedAt, station_sprint_id AS sprintId, created_at AS createdAt FROM memory_batches WHERE id = ? AND project_id = ?`)
        .get<Omit<Batch, 'lessons'> & { lessons: string }>(id, projectId);
      return r && { ...r, lessons: JSON.parse(r.lessons) as KeptLesson[] };
    },
    commitOf(batchId: string): BatchCommit | undefined {
      const r = db.prepare('SELECT sha, entry_ids_json AS ids FROM memory_commits WHERE batch_id = ?').get<{ sha: string; ids: string }>(batchId);
      return r && { sha: r.sha, entryIds: JSON.parse(r.ids) as string[] };
    },
    draft(r: { projectId: string; baseSha: string; contentHash: string; lessons: readonly KeptLesson[]; sprintId: string | null; at: number }): string {
      const id = newId(r.at);
      db.prepare("INSERT INTO memory_batches (id, project_id, station_sprint_id, base_sha, content_hash, note_ids_json, state, created_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?)")
        .run(id, r.projectId, r.sprintId, r.baseSha, r.contentHash, JSON.stringify(r.lessons), r.at);
      return id;
    },
    /** Gọi trong transaction của bên gọi. */
    committed(id: string, r: { by: string; baseSha: string; branch: string; sha: string; contentHash: string; entryIds: readonly string[]; lessons: readonly KeptLesson[] }): void {
      const at = now();
      db.prepare("UPDATE memory_batches SET state = 'committed', decided_by = ?, decided_at = ?, base_sha = ?, branch = ?, note_ids_json = ? WHERE id = ?").run(r.by, at, r.baseSha, r.branch, JSON.stringify(r.lessons), id);
      db.prepare('INSERT INTO memory_commits (sha, batch_id, content_hash, entry_ids_json, created_at) VALUES (?, ?, ?, ?, ?)').run(r.sha, id, r.contentHash, JSON.stringify(r.entryIds), at);
    },
    setState: (id: string, state: Batch['state'], prUrl: string | null = null): void =>
      void db.prepare('UPDATE memory_batches SET state = ?, pr_url = coalesce(?, pr_url) WHERE id = ?').run(state, prUrl, id),
    /** Lần chốt từ trạm đã có link PR, từ `since` tới nay: để báo nốt link mà trạm có thể chưa nhận. */
    fromStation: (since: number): { id: string; projectId: string; sprintId: string; prUrl: string; lessons: KeptLesson[] }[] =>
      db.prepare('SELECT id, project_id AS projectId, station_sprint_id AS sprintId, pr_url AS prUrl, note_ids_json AS lessons FROM memory_batches WHERE station_sprint_id IS NOT NULL AND pr_url IS NOT NULL AND decided_at >= ? ORDER BY id')
        .all<{ id: string; projectId: string; sprintId: string; prUrl: string; lessons: string }>(since).map((r) => ({ ...r, lessons: JSON.parse(r.lessons) as KeptLesson[] })),
    /** Đã có commit mà chưa có link PR, mới nhất trước. `sprintId` null = các lần chọn từ ghi nhớ của máy này. Quá 30 ngày thì thôi nhắc, commit và branch vẫn còn. */
    unfinished: (projectId: string, sprintId: string | null): (Pick<Batch, 'id' | 'contentHash' | 'sprintId' | 'state'> & { branch: string; sha: string; decidedAt: number; lessons: KeptLesson[] })[] =>
      db.prepare(`SELECT b.id, b.content_hash AS contentHash, b.station_sprint_id AS sprintId, b.state, b.branch, c.sha, b.decided_at AS decidedAt, b.note_ids_json AS lessons
        FROM memory_batches b JOIN memory_commits c ON c.batch_id = b.id
        WHERE b.project_id = ? AND b.state <> 'draft' AND b.pr_url IS NULL AND b.branch IS NOT NULL AND b.station_sprint_id IS ? AND b.decided_at >= ? ORDER BY b.decided_at DESC, b.id DESC LIMIT ?`)
        .all<Pick<Batch, 'id' | 'contentHash' | 'sprintId' | 'state'> & { branch: string; sha: string; decidedAt: number; lessons: string }>(projectId, sprintId, now() - MEMORY_NOTE_LIMITS.unfinishedDays * 86_400_000, MEMORY_NOTE_LIMITS.unfinished)
        .map((r) => ({ ...r, lessons: JSON.parse(r.lessons) as KeptLesson[] })),
    /** Các lần chưa đẩy được của cùng sprint mà mọi bài học đều nằm trong lần `b` đã đẩy: không còn cần nữa. */
    replacedBy: (projectId: string, b: Batch): { id: string; branch: string; sha: string }[] => {
      const ids = new Set(b.lessons.flatMap(idsOf));
      return db.prepare(`SELECT b.id, b.branch, c.sha, b.note_ids_json AS lessons FROM memory_batches b JOIN memory_commits c ON c.batch_id = b.id
        WHERE b.project_id = ? AND b.station_sprint_id = ? AND b.id <> ? AND b.state = 'failed' AND b.branch IS NOT NULL AND b.pr_url IS NULL`)
        .all<{ id: string; branch: string; sha: string; lessons: string }>(projectId, b.sprintId, b.id)
        .filter((r) => (JSON.parse(r.lessons) as KeptLesson[]).flatMap(idsOf).every((id) => ids.has(id)));
    },
    /** Branch của lần chốt đã dọn: lần đó thôi hiện và không làm tiếp được. Dòng commit vẫn giữ. */
    dropped: (id: string): void => void db.prepare('UPDATE memory_batches SET branch = NULL WHERE id = ?').run(id),
    /** Số lần đã chốt của project: gốc để đặt số cho branch kế tiếp. */
    count: (projectId: string): number =>
      db.prepare("SELECT COUNT(*) AS n FROM memory_batches WHERE project_id = ? AND state <> 'draft'").get<{ n: number }>(projectId)?.n ?? 0,
    purge: (): void => void db.prepare("DELETE FROM memory_batches WHERE state = 'draft' AND created_at < ?").run(now() - DRAFT_KEEP_MS),
  };
}
export type BatchStore = ReturnType<typeof createBatchStore>;
