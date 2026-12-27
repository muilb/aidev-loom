// Chữ dở của một session (F03 R4c): ghép các đợt push của `session:<id>` bằng `reducePartial`. Không tự subscribe: nhận đợt
// push qua `feed` mà `useTranscript` gọi trên cùng lượt nghe, nên `text_partial_end` và mục transcript thay thế (engine đẩy
// trong cùng một đợt) được vẽ cùng một lần: nội dung không hiện hai lần. Chỉ ở state của renderer, không ghi đi đâu. Mở lại
// màn khi khối còn đang viết: `seed` nạp bản hiện tại của engine (F03 R4d); khối bị ngắt thì rời màn hay tải lại là mất.
import type { Id, PartialTextSnapshot, SessionTopicEvent } from '@aidev/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useEngineRecovered } from '../../../engine/connection.tsx';
import { EMPTY_PARTIAL, forgetClosed, interruptOpen, partialEventsOf, reducePartial, seedPartial, type PartialState } from './partial.ts';

export interface UsePartialText {
  partial: PartialState;
  /** Đưa một đợt push vào; ổn định theo session + bộ lọc. */
  feed(events: readonly SessionTopicEvent[]): void;
  /** Bản hiện tại của khối đang viết khi mở màn (`session.transcript` → `live.partial`); ổn định theo session. */
  seed(snapshot: PartialTextSnapshot | null): void;
}

/**
 * `stepRunId`: lọc theo bước như `useTranscript`. `running`: session đang ở `running`; `false` → khối còn mở thành bị ngắt
 * (vắng = không biết trạng thái, không đánh dấu).
 */
export function usePartialText(sessionId: Id, stepRunId: Id | undefined, running: boolean | undefined): UsePartialText {
  const [state, setState] = useState(() => ({ sessionId, partial: EMPTY_PARTIAL }));

  /** Đổi chữ dở của session đang xem; state của session cũ bị bỏ. */
  const change = useCallback(
    (fn: (p: PartialState) => PartialState) => setState((s) => ({ sessionId, partial: fn(s.sessionId === sessionId ? s.partial : EMPTY_PARTIAL) })),
    [sessionId],
  );
  const feed = useCallback(
    (events: readonly SessionTopicEvent[]) => {
      const mine = partialEventsOf(events, stepRunId);
      if (mine.length > 0) change((p) => mine.reduce(reducePartial, p));
    },
    [change, stepRunId],
  );
  const seed = useCallback(
    (snapshot: PartialTextSnapshot | null) => {
      if (snapshot !== null) change((p) => seedPartial(p, snapshot));
    },
    [change],
  );

  useEffect(() => {
    if (running === false) setState((s) => (s.partial.open === null ? s : { ...s, partial: interruptOpen(s.partial) }));
  }, [running]);

  useEngineRecovered(() => change(forgetClosed));

  return { partial: state.sessionId === sessionId ? state.partial : EMPTY_PARTIAL, feed, seed };
}
