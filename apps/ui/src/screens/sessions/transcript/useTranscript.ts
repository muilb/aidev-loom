// Dữ liệu tab Hội thoại (F03 R4, §6): trang mới nhất qua `session.transcript`, mục mới qua topic `session:<id>`
// (không poll, không tải lại toàn bộ — AC-03-01), cuộn lên tải trang cũ hơn bằng `nextCursor`.
// Đổi session → dữ liệu của session cũ bị bỏ ngay, không bao giờ trả về cho session mới (F03 R9, AC-03-04).
// Trang mới nhất kèm `live` (F03 R4d): chữ đang viết đưa cho `onLive`, tin chưa chạy giữ ở `queued`.
import type { ApiError, Id, QueuedInput, SessionLive, SessionTopicEvent, TranscriptEntry } from '@aidev/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { appendEntries, prependEntries } from './model.ts';

/** Số mục mỗi trang (≤ `TRANSCRIPT_PAGE_MAX` = 200, AC-03-03). */
export const TRANSCRIPT_PAGE_SIZE = 100;

export interface TranscriptState {
  sessionId: Id;
  entries: TranscriptEntry[];
  /** Đã có trang đầu (mới nhất). */
  loaded: boolean;
  /** Cursor trang cũ hơn; `null` = đã tải hết. */
  olderCursor: string | null;
  loadingOlder: boolean;
  error: ApiError | null;
  /** Tin chat chưa chạy lúc đọc trang đầu (`live.queuedInput`); `after` = id mục cuối của trang đó ('' = trang rỗng). */
  queued: (QueuedInput & { after: string }) | null;
}

/** Nghe trên cùng lượt subscribe / trang đầu của tab. */
export interface TranscriptListeners {
  /** Nguyên mỗi đợt push của `session:<id>` (chữ dở, `usePartialText`). */
  onPush?(events: readonly SessionTopicEvent[]): void;
  /** `live` của trang đầu, cùng lần cập nhật với các mục của trang. */
  onLive?(live: SessionLive): void;
}

export interface UseTranscript extends TranscriptState {
  loadOlder(): void;
}

const initial = (sessionId: Id): TranscriptState => ({
  sessionId, entries: [], loaded: false, olderCursor: null, loadingOlder: false, error: null, queued: null,
});

/** Mục transcript trong một đợt push của `session:<id>`. */
export function transcriptEntriesOf(events: readonly SessionTopicEvent[]): TranscriptEntry[] {
  return events.flatMap((e) => (e.type === 'transcript' ? e.entries : []));
}

/**
 * `stepRunId` (F03 R2: bấm bước ở dải bước) → chỉ mục của step run đó, cả trang tải và mục push. Nơi gọi dựng lại
 * component (`key`) khi đổi bộ lọc nên trạng thái cũ không lẫn vào.
 * `listen`: một subscribe cho cả tab, chữ dở đóng cùng một lần vẽ với mục transcript thay nó. Subscribe TRƯỚC rồi mới đọc
 * trang đầu (02 §11), để không lỡ bản vá nào sau bản hiện tại của `live`.
 */
export function useTranscript(sessionId: Id, stepRunId?: Id, listen: TranscriptListeners = {}): UseTranscript {
  const engine = useEngine();
  const listeners = useRef(listen);
  useEffect(() => {
    listeners.current = listen;
  });
  const [state, setState] = useState<TranscriptState>(() => initial(sessionId));
  // Chỉ cập nhật khi kết quả thuộc đúng session đang xem.
  const update = useCallback(
    (fn: (s: TranscriptState) => TranscriptState) => setState((s) => (s.sessionId === sessionId ? fn(s) : s)),
    [sessionId],
  );

  const busy = useRef(false);
  const filter = stepRunId === undefined ? {} : { stepRunId };
  useEffect(() => {
    setState(initial(sessionId));
    busy.current = false;
    let alive = true;
    const unsubscribe = engine.subscribe(`session:${sessionId}`, (events) => {
      if (alive) listeners.current.onPush?.(events);
      const entries = transcriptEntriesOf(events).filter((e) => stepRunId === undefined || e.stepRunId === stepRunId);
      if (alive && entries.length > 0) update((s) => ({ ...s, entries: appendEntries(s.entries, entries) }));
    });
    engine.call('session.transcript', { sessionId, ...filter, limit: TRANSCRIPT_PAGE_SIZE }).then(
      (page) => {
        if (!alive) return;
        if (page.live) listeners.current.onLive?.(page.live);
        const q = page.live?.queuedInput;
        const queued = q ? { ...q, after: page.items.at(-1)?.id ?? '' } : null;
        // Push có thể tới trước trang đầu: giữ mục push không có trong trang.
        update((s) => ({ ...s, loaded: true, olderCursor: page.nextCursor, entries: appendEntries(page.items, s.entries), queued }));
      },
      (err: unknown) => {
        if (alive) update((s) => ({ ...s, loaded: true, error: toApiError(err) }));
      },
    );
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [engine, sessionId, stepRunId, update]);

  const loadOlder = useCallback(() => {
    const cursor = state.sessionId === sessionId ? state.olderCursor : null;
    if (cursor === null || busy.current) return;
    busy.current = true;
    update((s) => ({ ...s, loadingOlder: true }));
    engine
      .call('session.transcript', { sessionId, ...filter, cursor, limit: TRANSCRIPT_PAGE_SIZE })
      .then(
        (page) => update((s) => ({ ...s, olderCursor: page.nextCursor, entries: prependEntries(s.entries, page.items), loadingOlder: false })),
        (err: unknown) => update((s) => ({ ...s, loadingOlder: false, error: toApiError(err) })),
      )
      .finally(() => {
        busy.current = false;
      });
  }, [engine, sessionId, stepRunId, state.sessionId, state.olderCursor, update]);

  // Lần render đầu sau khi đổi session: chưa chạy effect, không trả dữ liệu của session cũ.
  const view = state.sessionId === sessionId ? state : initial(sessionId);
  return { ...view, loadOlder };
}
