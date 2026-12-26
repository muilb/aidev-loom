// Chữ dở của một lượt agent (02 §5 "Chữ dở", §11; F03 R4c, T-04-34): gom tín hiệu `onPartialText` của provider, che
// phần đã ổn định (`redactStablePrefix`) rồi đẩy bản vá `text_partial` lên `session:<id>`, tối đa một lần mỗi
// `PARTIAL_TEXT_LIMITS.flushMs`. Mỗi session chạy một lượt agent một lúc (bước tuần tự, INV-02), nên nhịp của lượt cũng
// là nhịp của session (≤ 10 lần/s, NFR-03). Chỉ để hiển thị: KHÔNG ghi transcript, `events`, DB, log hay chuỗi hash.
import {
  PARTIAL_TEXT_LIMITS, partialTextPatch, redactStablePrefix, type AgentEvent, type AgentPartialText, type PartialTextEndReason,
  type SessionTopicEvent,
} from '@aidev/contracts';

export type PartialTextEvent = Extract<SessionTopicEvent, { type: 'text_partial' | 'text_partial_end' }>;

export interface PartialTextStream {
  /** Cho `AgentRunInput.onPartialText`. */
  readonly onPartialText: (p: AgentPartialText) => void;
  /** Ngay trước mục transcript của `e`: đóng khối đang mở; trả event phải đẩy TRƯỚC mục đó, trong cùng lần `publish`. */
  closeFor(e: AgentEvent): PartialTextEvent[];
  /** Hết lượt: khối còn mở (provider ném lỗi, hết stream không có done / error) đóng bằng `failed`; sau đó bỏ mọi tín hiệu. */
  finish(): void;
}

export interface PartialTextOptions {
  stepRunId: string;
  turn: number;
  publish(events: PartialTextEvent[]): void;
  /** Lỗi của phần hiển thị không được làm hỏng lượt agent: báo rồi bỏ qua. */
  onError?(err: unknown): void;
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
    return [{ type: 'text_partial', ...head(), ...p }];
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
    closeFor: (e) => end(endReasonOf(e)),
    finish() {
      const events = end('failed');
      finished = true;
      if (events.length) o.publish(events);
    },
  };
}
