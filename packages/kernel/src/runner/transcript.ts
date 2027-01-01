// Transcript agent (F06 R6, 02 §10.2): JSONL theo lượt ở `<AIDEV_HOME>/sessions/<id>/transcript/<stepRunId>-<turn>.jsonl`,
// MỌI chuỗi đã qua bộ che secret trước khi ghi đĩa (INV-12). Transcript không nằm trong `events`.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { type AgentEvent, AgentEventSchema, redactSecrets, type TranscriptEntry } from '@aidev/contracts';

export type TranscriptItem = TranscriptEntry['item'];

interface Line {
  ts: number;
  item: TranscriptItem;
}

/** Che secret ở mọi chuỗi của một giá trị JSON, cả tên khoá (giữ cấu trúc, không phá JSON). */
export function redactDeep<T>(v: T): T {
  if (typeof v === 'string') return redactSecrets(v) as T;
  if (Array.isArray(v)) return v.map((x: unknown) => redactDeep(x)) as T;
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [redactSecrets(k), redactDeep(x)])) as T;
  }
  return v;
}

/** Event của provider đã che secret. Che trước khi bước kiểm khuôn `structured`, nên bản được lưu là bản đã kiểm. `sdkSessionId` giữ nguyên để còn tiếp phiên. */
export const redactEvent = (e: AgentEvent): AgentEvent => (e.type === 'done' ? { ...redactDeep(e), sdkSessionId: e.sdkSessionId } : redactDeep(e));

export function sessionDir(home: string, sessionId: string): string {
  return path.join(home, 'sessions', sessionId);
}

export function transcriptDir(home: string, sessionId: string): string {
  return path.join(sessionDir(home, sessionId), 'transcript');
}

export function transcriptFile(home: string, sessionId: string, stepRunId: string, turn: number): string {
  return path.join(transcriptDir(home, sessionId), `${stepRunId}-${turn}.jsonl`);
}

export interface TranscriptWriter {
  readonly file: string;
  /** Ghi một mục (đã che secret); trả mục để đẩy topic `session:<id>`. */
  append(item: TranscriptItem, ts: number): TranscriptEntry;
}

export function openTranscript(home: string, sessionId: string, stepRunId: string, turn: number): TranscriptWriter {
  const file = transcriptFile(home, sessionId, stepRunId, turn);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let n = fs.existsSync(file) ? readLines(file).length : 0;
  return {
    file,
    append(item, ts) {
      const safe = redactDeep(item);
      fs.appendFileSync(file, `${JSON.stringify({ ts, item: safe } satisfies Line)}\n`, 'utf8');
      const entry: TranscriptEntry = { id: entryId(stepRunId, turn, n), stepRunId, turn, ts, item: safe };
      n++;
      return entry;
    },
  };
}

export function entryId(stepRunId: string, turn: number, line: number): string {
  return `${stepRunId}-${String(turn).padStart(5, '0')}-${String(line).padStart(6, '0')}`;
}

/** Nội dung một tệp lượt; tệp `.jsonl.gz` (nén khi dọn dữ liệu, F13 R9) được giải nén (tệp nén cụt: lấy phần đọc được). */
export function readTurnText(file: string): string {
  const buf = fs.readFileSync(file);
  if (!file.endsWith('.gz')) return buf.toString('utf8');
  return zlib.gunzipSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('utf8');
}

function readLines(file: string): Line[] {
  const out: Line[] = [];
  for (const raw of readTurnText(file).split('\n')) {
    if (raw.trim() === '') continue;
    try {
      out.push(JSON.parse(raw) as Line);
    } catch {
      // dòng cuối ghi dở khi crash: bỏ qua
    }
  }
  return out;
}

export interface TurnFile {
  stepRunId: string;
  turn: number;
  file: string;
}

/**
 * Mọi tệp lượt của session, theo thứ tự (step run id là ULID tăng dần; lượt tăng dần). Gồm cả `.jsonl.gz`;
 * một lượt có cả hai tệp (đang nén dở) → lấy tệp `.jsonl`.
 */
export function listTurnFiles(home: string, sessionId: string): TurnFile[] {
  const dir = transcriptDir(home, sessionId);
  if (!fs.existsSync(dir)) return [];
  const byTurn = new Map<string, TurnFile>();
  for (const name of fs.readdirSync(dir)) {
    const m = /^([0-9A-HJKMNP-TV-Z]{26})-(\d+)\.jsonl(\.gz)?$/.exec(name);
    const key = `${m?.[1]}-${m?.[2]}`;
    if (m?.[1] && m[2] && (!m[3] || !byTurn.has(key))) byTurn.set(key, { stepRunId: m[1], turn: Number(m[2]), file: path.join(dir, name) });
  }
  return [...byTurn.values()].sort((a, b) => (a.stepRunId === b.stepRunId ? a.turn - b.turn : a.stepRunId < b.stepRunId ? -1 : 1));
}

const KNOWN_TYPES: ReadonlySet<unknown> = new Set(['user', 'turn', ...AgentEventSchema.options.map((o) => o.shape.type.value)]);

/** Loại do bản app mới hơn ghi. Mục không có loại, hay loại đã biết mà sai khuôn, không thuộc trường hợp này: vẫn báo lỗi khi trả về. */
const isUnknown = (item: { type?: unknown } | null): boolean => typeof item?.type === 'string' && !KNOWN_TYPES.has(item.type);

/** Các mục của một lượt, số mục bỏ qua vì loại chưa biết, và giờ của dòng cuối tệp, kể cả dòng bị bỏ. `id` theo số dòng trong tệp nên không đổi khi có mục bị bỏ. */
export function readTurnCounted(f: TurnFile): { entries: TranscriptEntry[]; skipped: number; lastTs: number } {
  const all = readLines(f.file).map((l, i) => ({ id: entryId(f.stepRunId, f.turn, i), stepRunId: f.stepRunId, turn: f.turn, ts: l.ts, item: l.item }));
  const entries = all.filter((e) => !isUnknown(e.item));
  return { entries, skipped: all.length - entries.length, lastTs: all.at(-1)?.ts ?? 0 };
}

export function readTurn(f: TurnFile): TranscriptEntry[] {
  return readTurnCounted(f).entries;
}
