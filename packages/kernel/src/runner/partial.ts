// Chữ dở của một lượt agent (02 §5 "Chữ dở", §11; F03 R4c, T-04-34): gom tín hiệu `onPartialText` của provider, che
// phần đã ổn định (`redactStablePrefix`) rồi đẩy bản vá `text_partial` lên `session:<id>`, tối đa một lần mỗi
// `PARTIAL_TEXT_LIMITS.flushMs`. Mỗi session chạy một lượt agent một lúc (bước tuần tự, INV-02), nên nhịp của lượt cũng
// là nhịp của session (≤ 10 lần/s, NFR-03). Chỉ để hiển thị: KHÔNG ghi transcript, `events`, DB, log hay chuỗi hash.
// `snapshot()` trả phần ĐÃ đẩy của khối đang mở (F03 R4d, T-04-36) để client mở lại session ghép tiếp; chữ thô không rời hàm.
import {
  PARTIAL_TEXT_LIMITS, partialTextPatch, redactStablePrefix, type AgentEvent, type AgentPartialText, type PartialTextEndReason,
  type PartialTextSnapshot, type SessionTopicEvent,
} from '@aidev/contracts';

export type PartialTextEvent = Extract<SessionTopicEvent, { type: 'text_partial' | 'text_partial_end' }>;

export interface PartialTextStream {
  /** Cho `AgentRunInput.onPartialText`. */
  readonly onPartialText: (p: AgentPartialText) => void;
  /**
   * Ngay trước mục transcript của `e`: `e` kết thúc khối (`endsBlock`) → đóng khối đang mở, trả event phải đẩy TRƯỚC mục đó,
   * trong cùng lần `publish`. Event khác tới giữa lúc viết → khối viết tiếp, trả rỗng.
   */
  closeFor(e: AgentEvent): PartialTextEvent[];
  /** Hết lượt: khối còn mở (provider ném lỗi, hết stream không có done / error) đóng bằng `failed`; sau đó bỏ mọi tín hiệu. */
  finish(): void;
  /** Bản hiện tại của khối đang mở: đúng phần đã đẩy (đã che) và số bản vá; null khi không có khối mở hay chưa đẩy gì. */
  snapshot(): PartialTextSnapshot | null;
}

export interface PartialTextOptions {
  stepRunId: string;
  turn: number;
  publish(events: PartialTextEvent[]): void;
  /** Lỗi của phần hiển thị không được làm hỏng lượt agent: báo rồi bỏ qua. */
  onError?(err: unknown): void;
}

/** `e` kết thúc khối đang viết: bản `text` đầy đủ của khối, hoặc event kết thúc lượt. Event khác (tool, usage…) không ngắt khối. */
function endsBlock(e: AgentEvent): boolean {
  return e.type === 'text' || e.type === 'done' || e.type === 'error';
}

/** Event kết thúc lượt → lý do đóng khối (02 §11): dừng / huỷ / budget / timeout là `stopped`, lỗi khác là `failed`. */
export function endReasonOf(e: AgentEvent): PartialTextEndReason {
  if (e.type !== 'error') return 'final';
  return e.code === 'aborted' || e.code === 'timeout' ? 'stopped' : 'failed';
}

export function partialTextStream(o: PartialTextOptions): PartialTextStream {
  let block = 0;
  let open = false;
  /** Chữ thô của khối (chưa che, không bao giờ rời hàm này) và bản đã che đã đẩy. */
  let raw = '';
  let sent = '';
  /** Số bản vá đã đẩy của khối (02 §11 `seq`): bản kế tiếp mang `seq + 1`. */
  let seq = 0;
  /** Khối vượt `maxChars`: ngừng nhận thêm, chờ bản đầy đủ. */
  let full = false;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const head = () => ({ stepRunId: o.stepRunId, turn: o.turn, block });

  const patch = (): PartialTextEvent[] => {
    const next = redactStablePrefix(raw);
    const p = next.length <= PARTIAL_TEXT_LIMITS.maxChars ? partialTextPatch(sent, next) : null;
    if (!p) return [];
    sent = next;
    seq += 1;
    return [{ type: 'text_partial', ...head(), seq, ...p }];
  };
  const flush = (): void => {
    timer = undefined;
    try {
      const events = patch();
      if (events.length) o.publish(events);
    } catch (err) {
      o.onError?.(err);
    }
  };
  /** Đóng khối đang mở; `keep` = đẩy nốt phần đã ổn định (UI giữ lại với nhãn "bị ngắt"). Khối chưa hiện gì → không báo. */
  const end = (reason: PartialTextEndReason): PartialTextEvent[] => {
    if (!open) return [];
    clearTimeout(timer);
    timer = undefined;
    const events = reason === 'stopped' || reason === 'failed' ? patch() : [];
    if (sent !== '') events.push({ type: 'text_partial_end', ...head(), reason });
    open = full = false;
    raw = sent = '';
    seq = 0;
    block += 1;
    return events;
  };
  const receive = (p: AgentPartialText): void => {
    if (p.type === 'discard') {
      const events = end('discarded');
      if (events.length) o.publish(events);
      return;
    }
    open = true;
    if (full || raw.length + p.text.length > PARTIAL_TEXT_LIMITS.maxChars) {
      full = true;
      return;
    }
    raw += p.text;
    timer ??= setTimeout(flush, PARTIAL_TEXT_LIMITS.flushMs);
  };

  return {
    onPartialText(p) {
      if (finished) return;
      try {
        receive(p);
      } catch (err) {
        o.onError?.(err);
      }
    },
    closeFor: (e) => (endsBlock(e) ? end(endReasonOf(e)) : []),
    finish() {
      const events = end('failed');
      finished = true;
      if (events.length) o.publish(events);
    },
    snapshot: () => (open && sent !== '' ? { ...head(), seq, text: sent } : null),
  };
}
