// Chữ dở của một session (F03 R4c): ghép các đợt push của `session:<id>` bằng `reducePartial`. Không tự subscribe: nhận đợt
// push qua `feed` mà `useTranscript` gọi trên cùng lượt nghe, nên `text_partial_end` và mục transcript thay thế (engine đẩy
// trong cùng một đợt) được vẽ cùng một lần: nội dung không hiện hai lần. Chỉ ở state của renderer, không ghi đi đâu; rời màn
// hay tải lại thì mất.
import type { Id, SessionTopicEvent } from '@aidev/contracts';
import { useCallback, useEffect, useState } from 'react';
import { EMPTY_PARTIAL, interruptOpen, partialEventsOf, reducePartial, type PartialState } from './partial.ts';

export interface UsePartialText {
  partial: PartialState;
  /** Đưa một đợt push vào; ổn định theo session + bộ lọc. */
  feed(events: readonly SessionTopicEvent[]): void;
}

/**
 * `stepRunId`: lọc theo bước như `useTranscript`. `running`: session đang ở `running`; `false` → khối còn mở thành bị ngắt
 * (vắng = không biết trạng thái, không đánh dấu).
 */
export function usePartialText(sessionId: Id, stepRunId: Id | undefined, running: boolean | undefined): UsePartialText {
  const [state, setState] = useState(() => ({ sessionId, partial: EMPTY_PARTIAL }));

  const feed = useCallback(
    (events: readonly SessionTopicEvent[]) => {
      const mine = partialEventsOf(events, stepRunId);
      if (mine.length === 0) return;
      setState((s) => ({ sessionId, partial: mine.reduce(reducePartial, s.sessionId === sessionId ? s.partial : EMPTY_PARTIAL) }));
    },
    [sessionId, stepRunId],
  );

  useEffect(() => {
    if (running === false) setState((s) => (s.partial.open === null ? s : { ...s, partial: interruptOpen(s.partial) }));
  }, [running]);

  return { partial: state.sessionId === sessionId ? state.partial : EMPTY_PARTIAL, feed };
}
