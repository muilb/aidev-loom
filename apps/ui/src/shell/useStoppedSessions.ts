// Trạng thái của banner F16 R20: danh sách session dừng vì thoát app + lệnh chạy tiếp cả nhóm (T-16-26).
import type { ApiError, SessionsTopicEvent } from '@aidev/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngine } from '../engine/EngineProvider.tsx';
import { toApiError } from '../engine/transport.ts';
import { findStoppedSessions, type StopKind, type StoppedSession } from './resumable-sessions.ts';

export interface StoppedItem extends StoppedSession {
  /** Đang chờ `session.resume` trả lời. */
  busy: boolean;
  error: ApiError | null;
}

export interface StoppedSessions {
  items: readonly StoppedItem[];
  /** `session.resume` cho mọi session của nhóm còn trong danh sách; lỗi của một session ở lại dòng của nó. */
  resumeAll(kind: StopKind): void;
}

export function useStoppedSessions(): StoppedSessions {
  const engine = useEngine();
  const [items, setItems] = useState<readonly StoppedItem[]>([]);
  // Đã gửi lệnh mà chưa có kết quả: chặn bấm lặp trước khi React vẽ lại nút.
  const sending = useRef(new Set<string>());

  useEffect(() => {
    let live = true;
    // Session rời trạng thái dừng ở nơi khác (chạy tiếp từ màn session, huỷ, lưu trữ), kể cả trong lúc đang đọc danh sách.
    const left = new Set<string>();
    const off = engine.subscribe('sessions', (events: SessionsTopicEvent[]) => {
      for (const { node } of events) if (node.archived || (node.state !== 'failed' && node.state !== 'paused')) left.add(node.id);
      setItems((prev) => (prev.some((s) => left.has(s.id)) ? prev.filter((s) => !left.has(s.id)) : prev));
    });
    void findStoppedSessions(engine).then((found) => {
      if (live) setItems(found.filter((s) => !left.has(s.id)).map((s) => ({ ...s, busy: false, error: null })));
    });
    return () => {
      live = false;
      off();
    };
  }, [engine]);

  const resumeAll = useCallback(
    (kind: StopKind) => {
      const todo = items.filter((s) => s.kind === kind && !sending.current.has(s.id));
      const patch = (id: string, over: Partial<StoppedItem>): void => setItems((prev) => prev.map((s) => (s.id === id ? { ...s, ...over } : s)));
      for (const { id } of todo) {
        sending.current.add(id);
        patch(id, { busy: true, error: null });
        engine
          .call('session.resume', { sessionId: id })
          .then(
            () => setItems((prev) => prev.filter((s) => s.id !== id)),
            (err: unknown) => patch(id, { busy: false, error: toApiError(err) }),
          )
          .finally(() => sending.current.delete(id));
      }
    },
    [engine, items],
  );

  return { items, resumeAll };
}
