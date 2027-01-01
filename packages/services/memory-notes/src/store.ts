// Bảng `memory_notes` (F15 §6, 02 §10.1): nơi duy nhất đọc và ghi bảng này. Chữ tới đây đã được làm sạch (`clean.ts`).
import {
  GitPrOutputSchema, MEMORY_NOTE_LIMITS, PrUrlSchema, type MemoryLessonEdit, type MemoryNote, type MemoryNoteContent, type MemoryNoteStop,
} from '@aidev/contracts';
import { type KernelServices, newId, readSessionRow } from '@aidev/kernel';

/** Cột `note_json`. */
interface NoteJson {
  content: MemoryNoteContent;
  stop: MemoryNoteStop | null;
  lesson: MemoryLessonEdit | null;
  edited: boolean;
  stepId: string | null;
  cardId: string | null;
  commit: string | null;
}
interface Row { id: string; projectId: string; sessionId: string | null; origin: MemoryNote['origin']; json: string; state: MemoryNote['state']; rev: number; station: string | null; createdAt: number; decidedAt: number | null }

const SELECT = `SELECT id, project_id AS projectId, session_id AS sessionId, origin, note_json AS json, state, rev, station_note_id AS station,
  created_at AS createdAt, decided_at AS decidedAt FROM memory_notes`;
/** Ghi nhớ không chọn được giữ chừng này rồi xoá hẳn (R41). */
export const DROPPED_KEEP_MS = MEMORY_NOTE_LIMITS.droppedDays * 24 * 3_600_000;
const EDITED = "json_extract(note_json, '$.edited')";

/** `id`: bước chạy lại thì dùng lại mã cũ, để trạm thay chữ thay vì có thêm bản nữa (F17 R50). `autoSend`: xem migration 020. */
export interface NewNote extends Partial<Omit<NoteJson, 'content'>> { projectId: string; sessionId: string | null; stepRunId?: string; origin: MemoryNote['origin']; content: MemoryNoteContent; id?: string | undefined; autoSend?: string | undefined }

export function createNoteStore({ db, now }: Pick<KernelServices, 'db' | 'now'>) {
  /** PR đọc lúc xem, vì bước ghi nhớ có thể đứng trước bước tạo PR. */
  const prOf = (sessionId: string | null): string | null => {
    const json = sessionId === null ? null : (readSessionRow(db, sessionId)?.prOutputJson ?? null);
    const pr = json === null ? null : GitPrOutputSchema.safeParse(JSON.parse(json));
    const url = PrUrlSchema.safeParse(pr?.success ? pr.data.url : null);
    return url.success ? url.data : null;
  };
  const view = (r: Row): MemoryNote => {
    const { content, stop, lesson, edited, stepId, cardId, commit } = JSON.parse(r.json) as NoteJson;
    return {
      id: r.id, projectId: r.projectId, origin: r.origin, state: r.state, rev: r.rev, edited, content, stop, lesson,
      source: { sessionId: r.sessionId, stepId, cardId, commit, prUrl: prOf(r.sessionId) },
      onStation: r.station !== null, createdAt: r.createdAt, decidedAt: r.decidedAt,
    };
  };
  const get = (projectId: string, id: string): MemoryNote | undefined => {
    const r = db.prepare(`${SELECT} WHERE id = ? AND project_id = ?`).get<Row>(id, projectId);
    return r && view(r);
  };
  return {
    get,
    /** Mới trước; `before`: chỉ các ghi nhớ cũ hơn mã này. */
    list(q: { projectId: string; sessionId?: string | undefined; state?: string | undefined; before?: string | undefined; limit: number }): MemoryNote[] {
      const on = ([['session_id = ?', q.sessionId], ['state = ?', q.state], ['id < ?', q.before]] as const).filter(([, v]) => v !== undefined);
      const where = ['project_id = ?', ...on.map(([sql]) => sql)].join(' AND ');
      return db.prepare(`${SELECT} WHERE ${where} ORDER BY id DESC LIMIT ?`).all<Row>(q.projectId, ...on.map(([, v]) => v as string), q.limit).map(view);
    },
    add(n: NewNote): string {
      const at = now();
      const id = n.id ?? newId(at);
      const json: NoteJson = { content: n.content, stop: n.stop ?? null, lesson: n.lesson ?? null, edited: n.edited ?? false, stepId: n.stepId ?? null, cardId: n.cardId ?? null, commit: n.commit ?? null };
      db.prepare("INSERT INTO memory_notes (id, project_id, session_id, step_run_id, origin, note_json, state, rev, created_at, auto_send) VALUES (?, ?, ?, ?, ?, ?, 'open', 1, ?, ?)")
        .run(id, n.projectId, n.sessionId, n.stepRunId ?? null, n.origin, JSON.stringify(json), at, n.autoSend ?? null);
      return id;
    },
    edit(note: MemoryNote, content: MemoryNoteContent, lesson: MemoryLessonEdit | null): void {
      db.prepare("UPDATE memory_notes SET note_json = json_set(note_json, '$.content', json(?), '$.lesson', json(?), '$.edited', json('true')), rev = rev + 1, auto_send = 'edited' WHERE id = ?")
        .run(JSON.stringify(content), JSON.stringify(lesson), note.id);
    },
    setState: (id: string, state: MemoryNote['state']): void =>
      void db.prepare('UPDATE memory_notes SET state = ?, decided_at = ? WHERE id = ?').run(state, state === 'open' ? null : now(), id),
    /** Bản cũ của chính bước này mà chưa ai sửa hay quyết: lần chạy mới thay nó (R34). Trả các mã đã bỏ, cũ trước. */
    clearStep: (sessionId: string, stepId: string): string[] =>
      db.prepare(`DELETE FROM memory_notes WHERE session_id = ? AND origin = 'agent' AND state = 'open' AND ${EDITED} = 0 AND json_extract(note_json, '$.stepId') = ? RETURNING id`).all<{ id: string }>(sessionId, stepId).map((r) => r.id).sort(),
    /** Ghi nhớ của AI còn giữ trong session, tính vào trần mỗi session. */
    kept: (sessionId: string): number =>
      db.prepare("SELECT COUNT(*) AS n FROM memory_notes WHERE session_id = ? AND origin = 'agent' AND state <> 'dropped'").get<{ n: number }>(sessionId)?.n ?? 0,
    /** Bỏ ghi nhớ thất bại mà chưa ai sửa hay quyết (R35). `id`: mã đã bỏ; `free`: sau đó không còn cái nào. */
    clearFailure(sessionId: string): { free: boolean; id: string | undefined } {
      const id = db.prepare(`DELETE FROM memory_notes WHERE session_id = ? AND origin = 'engine' AND state = 'open' AND ${EDITED} = 0 RETURNING id`).get<{ id: string }>(sessionId)?.id;
      return { id, free: db.prepare("SELECT 1 AS x FROM memory_notes WHERE session_id = ? AND origin = 'engine' LIMIT 1").get(sessionId) === undefined };
    },
    /** Ghi nhớ của các session làm thẻ mà app được tự gửi, xét riêng ghi nhớ: còn đó, chưa ai sửa; mới nhất trước. `onStation`: đã lên trạm hay chưa. */
    sendable: (onStation: boolean, sessionId: string | null = null): MemoryNote[] =>
      db.prepare(`${SELECT} WHERE auto_send = 'ok' AND state = 'open' AND ${EDITED} = 0 AND (station_note_id IS NOT NULL) = ? AND session_id = coalesce(?, session_id)
        AND session_id IN (SELECT session_id FROM board_link) ORDER BY id DESC LIMIT 500`)
        .all<Row>(onStation ? 1 : 0, sessionId).map(view),
    find(id: string): MemoryNote | undefined {
      const r = db.prepare(`${SELECT} WHERE id = ?`).get<Row>(id);
      return r && view(r);
    },
    autoSend: (id: string): string | null => db.prepare('SELECT auto_send AS a FROM memory_notes WHERE id = ?').get<{ a: string | null }>(id)?.a ?? null,
    sent: (id: string): void => void db.prepare('UPDATE memory_notes SET station_note_id = id WHERE id = ?').run(id),
    /** Trạm không nhận: giữ lý do và thôi tự gửi. */
    refused: (id: string, why: string): void => void db.prepare('UPDATE memory_notes SET auto_send = ? WHERE id = ?').run(why, id),
    purge: (): void => void db.prepare("DELETE FROM memory_notes WHERE state = 'dropped' AND decided_at < ?").run(now() - DROPPED_KEEP_MS),
    hasProject: (id: string): boolean => db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').get(id) !== undefined,
    /** Thẻ mà session đang làm (F17); null = không làm thẻ nào. */
    cardOf: (sessionId: string): string | null =>
      db.prepare('SELECT card_id AS id FROM board_link WHERE session_id = ? ORDER BY created_at DESC LIMIT 1').get<{ id: string }>(sessionId)?.id ?? null,
  };
}
export type NoteStore = ReturnType<typeof createNoteStore>;
