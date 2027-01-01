// Query xem session (F03 §6, T-03-04): `session.get`, `session.transcript` (trang ≤ 200, mới nhất trước, đọc lùi theo
// vị trí dòng; trang mới nhất kèm `live`: chữ đang viết, tin chưa chạy, F03 R4d), `session.events` (event miền của session theo id, tăng dần hoặc mới nhất trước). Không query nào đọc quá 500 bản ghi (INV-11).
import { ApiFailure, apiError, type ApiParsedInput, type DomainEventView, type SessionTranscriptPage, type TranscriptEntry } from '@aidev/contracts';
import { type EventRow, toView } from '@aidev/event-log';
import type { KernelServices } from '../services.ts';
import { requireSessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { withCurrentState } from './attachments.ts';
import { sessionLive } from './live.ts';
import { listTurnFiles, readTurnCounted, type TurnFile } from './transcript.ts';

type Page<T> = { items: T[]; nextCursor: string | null };

function badCursor(): never {
  throw new ApiFailure(apiError('invalid_input', 'cursor không hợp lệ', { fieldErrors: { cursor: 'invalid' } }));
}

/** Cursor transcript = id của mục cũ nhất trang trước (`<stepRunId>-<turn>-<line>`): trang sau lấy các mục đứng trước nó. */
function parseEntryCursor(cursor: string): { stepRunId: string; turn: number; line: number } {
  const m = /^([0-9A-HJKMNP-TV-Z]{26})-(\d{5})-(\d{6})$/.exec(cursor);
  if (!m?.[1] || !m[2] || !m[3]) badCursor();
  return { stepRunId: m[1], turn: Number(m[2]), line: Number(m[3]) };
}

function before(f: TurnFile, c: { stepRunId: string; turn: number }): -1 | 0 | 1 {
  if (f.stepRunId !== c.stepRunId) return f.stepRunId < c.stepRunId ? -1 : 1;
  return f.turn === c.turn ? 0 : f.turn < c.turn ? -1 : 1;
}

/**
 * Trang mới nhất đọc `live` trong cùng lần xử lý đồng bộ với các mục (02 §11): khối vừa đóng đã có mục `text` trong trang
 * và không còn trong `live`; tin vừa mở lượt đã có mục `user` và không còn là `queuedInput`.
 */
export function sessionTranscript(services: KernelServices, rt: KernelRuntime, input: ApiParsedInput<'session.transcript'>): SessionTranscriptPage {
  const row = requireSessionRow(services.db, input.sessionId);
  const c = input.cursor ? parseEntryCursor(input.cursor) : null;
  let files = listTurnFiles(rt.home, row.id);
  if (input.stepRunId) files = files.filter((f) => f.stepRunId === input.stepRunId);
  const picked: TranscriptEntry[] = [];
  let more = false;
  let skipped = 0;
  for (let i = files.length - 1; i >= 0; i--) {
    const f = files[i];
    if (!f) continue;
    const pos = c ? before(f, c) : -1;
    if (pos === 1) continue;
    const turn = readTurnCounted(f);
    skipped += turn.skipped;
    let entries = turn.entries;
    if (pos === 0 && c) entries = entries.filter((e) => parseEntryCursor(e.id).line < c.line);
    const room = input.limit - picked.length;
    if (entries.length > room) {
      picked.unshift(...entries.slice(entries.length - room));
      more = true;
      break;
    }
    picked.unshift(...entries);
    if (picked.length === input.limit) {
      more = i > 0;
      break;
    }
  }
  if (skipped > 0) rt.onError?.(new Error(`session.transcript: bỏ qua ${skipped} mục có loại chưa biết (do bản app mới hơn ghi)`));
  const first = picked[0];
  const page = { items: withCurrentState(rt, row.id, picked), nextCursor: more && first ? first.id : null };
  return c ? page : { ...page, live: sessionLive(services, rt, row, input.stepRunId) };
}

export function sessionEvents(services: KernelServices, input: ApiParsedInput<'session.events'>): Page<DomainEventView> {
  const row = requireSessionRow(services.db, input.sessionId);
  let after = 0;
  if (input.cursor) {
    if (!/^\d{1,15}$/.test(input.cursor)) badCursor();
    after = Number(input.cursor);
  }
  // `desc` (tab Sự kiện, mới nhất trên cùng): không có cursor → trang mới nhất; trang sau lấy id nhỏ hơn cursor.
  const desc = input.order === 'desc';
  const rows = services.db
    .prepare(
      `SELECT id, ts, session_id AS sessionId, type, actor, payload_json AS payloadJson, key_id AS keyId, hash_prev AS hashPrev, hash, mac
         FROM events WHERE session_id = ? AND ${desc ? 'id < ?' : 'id > ?'} ORDER BY id ${desc ? 'DESC' : 'ASC'} LIMIT ?`,
    )
    .all<EventRow>(row.id, desc && !input.cursor ? Number.MAX_SAFE_INTEGER : after, input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return { items: page.map(toView), nextCursor: rows.length > input.limit && last ? String(last.id) : null };
}
