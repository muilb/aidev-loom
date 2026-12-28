// `stream_event` của Claude Agent SDK → chữ dở `onPartialText` (02 §5 "Chữ dở", F06 R6b). Không I/O.
// Chỉ khối chữ của câu trả lời ở message cấp trên cùng: bỏ suy nghĩ (`thinking_delta`), JSON của tool (`input_json_delta`)
// và mọi message của agent con (`parent_tool_use_id` khác null). Chữ thô, chưa che: kernel che trước khi đẩy lên UI.
import type { SDKMessage, SDKPartialAssistantMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, AgentPartialText } from '@aidev/contracts';

/**
 * Trạng thái chữ dở của một lượt.
 * - `open`: đã gửi `delta` có chữ cho khối đang viết mà provider chưa phát event `text` của khối đó. Khối chỉ có khoảng trắng
 *   không tính: `mapMessage` không phát `text` cho nó.
 * - `held`: chữ của khối chữ kế tiếp tới khi khối trước còn mở; gửi sau event `text` của khối trước để kernel không nối nhầm.
 */
export interface PartialState {
  open: boolean;
  held: string | null;
}

export function newPartialState(): PartialState {
  return { open: false, held: null };
}

const hasText = (s: string): boolean => s.trim() !== '';

/**
 * Một `stream_event` → tín hiệu chữ dở. `message_start` mới khi khối còn mở = SDK viết lại (thử lại lời gọi model sau
 * khi stream đứt, fixture `partial-retry`) → `discard`.
 */
export function mapStreamEvent(msg: SDKPartialAssistantMessage, st: PartialState): AgentPartialText[] {
  if (msg.parent_tool_use_id !== null) return [];
  const e = msg.event;
  if (e.type === 'message_start') {
    st.held = null;
    if (!st.open) return [];
    st.open = false;
    return [{ type: 'discard' }];
  }
  if (e.type === 'content_block_start' && e.content_block.type === 'text' && st.open) {
    st.held = '';
    return [];
  }
  if (e.type !== 'content_block_delta' || e.delta.type !== 'text_delta' || e.delta.text === '') return [];
  if (st.held !== null) {
    st.held += e.delta.text;
    return [];
  }
  st.open ||= hasText(e.delta.text);
  return [{ type: 'delta', text: e.delta.text }];
}

/** Provider vừa phát event `text`: khối đang mở đã đóng; chữ đã giữ của khối kế tiếp được gửi lúc này. */
export function partialClosed(st: PartialState): AgentPartialText[] {
  const held = st.held ?? '';
  st.held = null;
  st.open = hasText(held);
  return held === '' ? [] : [{ type: 'delta', text: held }];
}

/** Nối trạng thái chữ dở vào vòng lặp của provider. Không có `onPartialText` → không làm gì. */
export interface PartialRelay {
  /** `stream_event` → chữ dở, trả `true` (message đã xử lý xong); message khác → `false`. */
  take(msg: SDKMessage): boolean;
  /** Phát `events` qua provider; sau mỗi event `text` (khi kernel đã nhận) thì khối đang mở đóng. Event khác không ngắt khối. */
  after(events: Iterable<AgentEvent>): Generator<AgentEvent>;
}

export function partialRelay(emit: ((p: AgentPartialText) => void) | undefined): PartialRelay {
  const st = newPartialState();
  const send = (list: readonly AgentPartialText[]): void => {
    if (emit) for (const p of list) emit(p);
  };
  return {
    take(msg) {
      if (msg.type !== 'stream_event') return false;
      send(mapStreamEvent(msg, st));
      return true;
    },
    *after(events) {
      for (const e of events) {
        yield e;
        if (e.type === 'text') send(partialClosed(st));
      }
    },
  };
}
