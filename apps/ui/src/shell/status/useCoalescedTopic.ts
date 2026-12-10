// Subscribe một topic engine, gộp cập nhật giao diện tối đa 10 lần/giây (F16 R8, NFR-03). Không poll.
import type { Topic, TopicEvent } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';

/** 10 lần/giây. */
export const STATUS_FLUSH_MS = 100;

export function useCoalescedTopic<T extends Topic, S>(topic: T, initial: S, reduce: (state: S, event: TopicEvent<T>) => S, intervalMs = STATUS_FLUSH_MS): S {
  const engine = useEngine();
  const [state, setState] = useState(initial);
  const reduceRef = useRef(reduce);
  useEffect(() => {
    reduceRef.current = reduce;
  });

  useEffect(() => {
    let pending: { value: S } | null = null;
    let latest = initial;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastFlush = -Infinity;
    const flush = (): void => {
      timer = null;
      lastFlush = Date.now();
      if (pending) setState(pending.value);
      pending = null;
    };
    const unsubscribe = engine.subscribe(topic, (events) => {
      for (const e of events) latest = reduceRef.current(latest, e);
      pending = { value: latest };
      if (timer === null) timer = setTimeout(flush, Math.max(0, lastFlush + intervalMs - Date.now()));
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
    // `initial` chỉ dùng lúc subscribe.
  }, [engine, topic, intervalMs]);

  return state;
}

/** Thời điểm hiện tại, cập nhật mỗi `intervalMs` khi `active` (đếm ngược 429, "2 phút trước"). */
export function useNow(intervalMs: number, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, active]);
  return now;
}
