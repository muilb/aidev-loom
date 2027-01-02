// Đọc, ghi dòng `notes` (F17 R50–R52). Không có luật.
import type { Db } from '@aidev/adapter-store';
import { type SprintNotes, STATION_NOTE_LIMITS, type StationNote, type StationNoteLog } from '@aidev/contracts';

const DAY_MS = 24 * 60 * 60 * 1000;
const COLUMNS = {
  id: 'id', sprintId: 'sprint_id', cardId: 'card_id', origin: 'origin', content: 'content_json', stop: 'stop_json', commit: 'commit_sha', prUrl: 'pr_url',
  memberId: 'member_id', deviceId: 'device_id', rev: 'rev', edited: 'edited', late: 'late', state: 'state', lesson: 'lesson_json', mergedInto: 'merged_into',
  decidedBy: 'decided_by', decidedAt: 'decided_at', lessonPrUrl: 'lesson_pr_url', making: 'making_json', createdAt: 'created_at', updatedAt: 'updated_at',
} as const satisfies Record<keyof Omit<StationNote, 'wantedBy'>, string>;
type Column = keyof typeof COLUMNS;
const KEYS = Object.keys(COLUMNS) as Column[];
const JSON_KEYS: readonly Column[] = ['content', 'stop', 'lesson', 'making'];
const SELECT = `SELECT ${KEYS.map((k) => `${COLUMNS[k]} AS "${k}"`).join(', ')},
  (SELECT json_group_array(member_id) FROM (SELECT member_id FROM note_wants w WHERE w.note_id = notes.id ORDER BY w.at, w.member_id)) AS wantedBy FROM notes`;

type Row = Record<Column | 'wantedBy', string | number | null>;
const parsed = (v: string | number | null): unknown => (v === null ? null : JSON.parse(String(v)));
const toNote = (row: Row): StationNote => ({
  ...row, ...Object.fromEntries([...JSON_KEYS, 'wantedBy' as const].map((k) => [k, parsed(row[k])])), edited: row.edited === 1, late: row.late === 1,
}) as unknown as StationNote;

export function readNote(db: Db, id: string): StationNote | undefined {
  const row = db.prepare(`${SELECT} WHERE id = ?`).get<Row>(id);
  return row && toNote(row);
}

export function writeNote(db: Db, n: StationNote): void {
  const value = (k: Column) => (JSON_KEYS.includes(k) ? (n[k] === null ? null : JSON.stringify(n[k])) : typeof n[k] === 'boolean' ? Number(n[k]) : n[k]) as string | number | null;
  db.prepare(`INSERT INTO notes (${KEYS.map((k) => COLUMNS[k]).join(', ')}) VALUES (${KEYS.map(() => '?').join(', ')})
    ON CONFLICT (id) DO UPDATE SET ${KEYS.slice(1).map((k) => `${COLUMNS[k]} = excluded.${COLUMNS[k]}`).join(', ')}`).run(...KEYS.map(value));
}

export interface NoteSprint { projectId: string; closedAt: number | null; refused: number }
export const readNoteSprint = (db: Db, id: string): NoteSprint | undefined =>
  db.prepare('SELECT project_id AS projectId, closed_at AS closedAt, notes_refused AS refused FROM sprints WHERE id = ?').get<NoteSprint>(id);
export const countRefused = (db: Db, sprintId: string): unknown => db.prepare('UPDATE sprints SET notes_refused = notes_refused + 1 WHERE id = ?').run(sprintId);

export function countNotes(db: Db, by: 'sprint_id' | 'card_id', id: string): number {
  return db.prepare(`SELECT COUNT(*) AS n FROM notes WHERE ${by} = ?`).get<{ n: number }>(id)?.n ?? 0;
}

export function readSprintNotes(db: Db, sprintId: string): SprintNotes | undefined {
  const sprint = readNoteSprint(db, sprintId);
  return sprint && {
    notes: db.prepare(`${SELECT} WHERE sprint_id = ? ORDER BY created_at, rowid LIMIT ?`).all<Row>(sprintId, STATION_NOTE_LIMITS.sprint).map(toNote),
    refused: sprint.refused, closedAt: sprint.closedAt,
  };
}

export function setWant(db: Db, noteId: string, memberId: string, want: boolean, at: number): void {
  if (want) db.prepare('INSERT INTO note_wants (note_id, member_id, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(noteId, memberId, at);
  else db.prepare('DELETE FROM note_wants WHERE note_id = ? AND member_id = ?').run(noteId, memberId);
}

export function logNote(db: Db, noteId: string, e: StationNoteLog[number]): void {
  db.prepare('INSERT INTO note_changes (note_id, at, member_id, device_id, action, fields_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(noteId, e.at, e.memberId, e.deviceId, e.action, JSON.stringify(e.fields));
}
export const readNoteLog = (db: Db, noteId: string): StationNoteLog | undefined => (readNote(db, noteId) === undefined ? undefined : db
  .prepare('SELECT at, member_id AS memberId, device_id AS deviceId, action, fields_json AS fields FROM note_changes WHERE note_id = ? ORDER BY id DESC LIMIT ?')
  .all<Omit<StationNoteLog[number], 'fields'> & { fields: string }>(noteId, STATION_NOTE_LIMITS.history).map((e) => ({ ...e, fields: JSON.parse(e.fields) as string[] })));

export const tooOld = (closedAt: number | null, now: number): boolean => closedAt !== null && now - closedAt > STATION_NOTE_LIMITS.keepDays * DAY_MS;
/** Ghi nhớ không được chọn của sprint đã đóng quá 30 ngày: xoá hẳn, kèm lịch sử của nó (R52). */
export function purgeNotes(db: Db, now: number): void {
  db.prepare(`DELETE FROM notes WHERE state <> 'chosen' AND sprint_id IN (SELECT id FROM sprints WHERE closed_at < ?)`).run(now - STATION_NOTE_LIMITS.keepDays * DAY_MS);
}
