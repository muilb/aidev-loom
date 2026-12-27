// Chữ dở của câu trả lời ở renderer (F03 R4c, 02 §5 "Chữ dở", §11): ghép bản vá `text_partial` của `session:<id>` thành
// khối đang viết, đóng theo `text_partial_end`. Thuần (không React). Chữ dở chỉ sống trong state của màn: không ghi đi đâu.
// Mở lại session đang viết (R4d): `seedPartial` nạp bản hiện tại của engine (`session.transcript` → `live.partial`), bản vá
// sau đó ghép tiếp theo `seq` (`partialPatchOrder`): bản đã có trong bản hiện tại → bỏ, thiếu bản giữa → bỏ khối.
// - `final` / `discarded` → bỏ (mục transcript tới ngay sau, cùng đợt push, thay tại chỗ).
// - `stopped` / `failed`, session rời `running` → giữ phần đã hiện, thành "bị ngắt" (mờ + nhãn, mất khi rời màn).
import {
  applyPartialTextPatch, partialPatchOrder, type Id, type PartialTextSnapshot, type SessionTopicEvent, type TranscriptEntry,
} from '@aidev/contracts';
import type { TranscriptRow } from './model.ts';

export type PartialTextEvent = Extract<SessionTopicEvent, { type: 'text_partial' | 'text_partial_end' }>;

export interface PartialBlock {
  /** `partial:<stepRunId>:<turn>:<block>`: khoá dòng, khác mọi id mục transcript. */
  key: string;
  stepRunId: Id;
  turn: number;
  block: number;
  /** Số bản vá đã ghép vào `text` (02 §11 `seq`). */
  seq: number;
  text: string;
}

export interface PartialState {
  /** Khối đang viết (một session chạy một lượt agent một lúc, INV-02). */
  open: PartialBlock | null;
  /** Khối bị ngắt còn giữ trên màn, cũ trước. */
  interrupted: readonly PartialBlock[];
}

export const EMPTY_PARTIAL: PartialState = { open: null, interrupted: [] };

/** Số khối bị ngắt giữ lại tối đa (mỗi khối ≤ `PARTIAL_TEXT_LIMITS.maxChars`). */
export const MAX_INTERRUPTED = 20;

type Head = Pick<PartialTextSnapshot, 'stepRunId' | 'turn' | 'block'>;
const keyOf = (e: Head): string => `partial:${e.stepRunId}:${e.turn}:${e.block}`;

/** Event chữ dở trong một đợt push, theo thứ tự; `stepRunId` (lọc ở dải bước) → chỉ của step run đó. */
export function partialEventsOf(events: readonly SessionTopicEvent[], stepRunId?: Id): PartialTextEvent[] {
  return events.filter(
    (e): e is PartialTextEvent => (e.type === 'text_partial' || e.type === 'text_partial_end') && (stepRunId === undefined || e.stepRunId === stepRunId),
  );
}

function keep(state: PartialState, block: PartialBlock): PartialState {
  return { open: null, interrupted: [...state.interrupted, block].slice(-MAX_INTERRUPTED) };
}

export function reducePartial(state: PartialState, e: PartialTextEvent): PartialState {
  const key = keyOf(e);
  const mine = state.open?.key === key ? state.open : null;
  if (e.type === 'text_partial_end') {
    if (mine === null) return state;
    return e.reason === 'stopped' || e.reason === 'failed' ? keep(state, mine) : { ...state, open: null };
  }
  // Khối mới (khối trước đã đóng, hoặc mất event đóng) bắt đầu từ chữ rỗng, `seq` 0.
  const order = partialPatchOrder(mine?.seq ?? 0, e.seq);
  if (order === 'stale') return state;
  // Mất một bản vá → bỏ chữ dở, chờ bản đầy đủ; bản vá từ đầu (`from` 0) tự đủ nên vẫn ghép được.
  const text = order === 'apply' || e.from === 0 ? applyPartialTextPatch(mine?.text ?? '', e) : null;
  if (text === null) return state.open === null ? state : { ...state, open: null };
  return { ...state, open: { key, stepRunId: e.stepRunId, turn: e.turn, block: e.block, seq: e.seq, text } };
}

/** `a` đã cùng hoặc đi xa hơn `b`: so step run (ULID), lượt, khối, rồi `seq`. */
function ahead(a: Head & { seq: number }, b: Head & { seq: number }): boolean {
  if (a.stepRunId !== b.stepRunId) return a.stepRunId > b.stepRunId;
  if (a.turn !== b.turn) return a.turn > b.turn;
  if (a.block !== b.block) return a.block > b.block;
  return a.seq >= b.seq;
}

/**
 * Nạp bản hiện tại của khối đang viết khi mở lại session (F03 R4d). Bản vá tới trước câu trả lời đã nằm trong bản hiện tại,
 * trừ khi khối đang hiện đã đi xa hơn (cùng hay mới hơn) → giữ. Không đụng khối bị ngắt. `null` (không có khối đang viết)
 * → giữ nguyên: bản vá đã tới là của khối mới hơn lúc đọc.
 */
export function seedPartial(state: PartialState, snap: PartialTextSnapshot | null): PartialState {
  if (snap === null || (state.open !== null && ahead(state.open, snap))) return state;
  return { ...state, open: { key: keyOf(snap), stepRunId: snap.stepRunId, turn: snap.turn, block: snap.block, seq: snap.seq, text: snap.text } };
}

/** Session rời `running` khi khối còn mở → giữ phần đã hiện, đánh dấu bị ngắt. */
export function interruptOpen(state: PartialState): PartialState {
  return state.open === null ? state : keep(state, state.open);
}

/**
 * Dòng hội thoại có khối bị ngắt: đứng ngay trước dòng lỗi / dừng của chính lượt đó (mục `error`, engine đẩy sau
 * `text_partial_end`), không có thì ở cuối. Khối đang viết không nằm ở đây (vẽ ngoài vùng `log`, xem `TranscriptView`).
 */
export function withInterrupted(rows: TranscriptRow[], entries: readonly TranscriptEntry[], blocks: readonly PartialBlock[]): TranscriptRow[] {
  if (blocks.length === 0) return rows;
  const before = new Map<string, PartialBlock[]>();
  const tail: PartialBlock[] = [];
  for (const b of blocks) {
    const err = entries.find((e) => e.item.type === 'error' && e.stepRunId === b.stepRunId && e.turn === b.turn);
    if (err) before.set(err.id, [...(before.get(err.id) ?? []), b]);
    else tail.push(b);
  }
  const row = (b: PartialBlock): TranscriptRow => ({ kind: 'interrupted', key: b.key, text: b.text });
  const out: TranscriptRow[] = [];
  for (const r of rows) {
    const placed = before.get(r.key);
    if (placed) {
      out.push(...placed.map(row));
      before.delete(r.key);
    }
    out.push(r);
  }
  // Không thấy dòng lỗi (nơi gọi đưa thiếu dòng): để cuối, không mất chữ.
  for (const left of before.values()) out.push(...left.map(row));
  return [...out, ...tail.map(row)];
}
