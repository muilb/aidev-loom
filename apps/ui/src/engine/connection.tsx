// Kết nối tới engine cho cả renderer (01 §4, F16 R29, T-04-35): một nguồn trạng thái chung, đọc `state()` lúc mount rồi
// nghe `onState`. Không có bridge (client headless) → engine luôn chạy. Component chỉ đọc qua `useEngineConnection()`;
// cách hiển thị (dòng báo, dòng "đang làm gì", khối bị ngắt) tự quyết theo `up` / `banner`.
import { EngineConnectionSchema, isEngineUp, type EngineConnection } from '@aidev/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ALWAYS_READY, type EngineConnectionBridge } from './transport.ts';

/** Dòng báo ở khung (F16 R29): đang chạy lại, đã thôi và chờ "Thử lại", hay dữ liệu cần bản app mới hơn; `null` = không có. */
export type EngineBanner = 'restarting' | 'gave_up' | 'data_too_new' | null;

export interface EngineConnectionView {
  connection: EngineConnection;
  /** Engine không bị ngắt (`isEngineUp`): khối đang viết còn mở, dòng "đang làm gì" như thường. */
  up: boolean;
  banner: EngineBanner;
  /** Nút "Thử lại"; lỗi bỏ qua (trạng thái mới tới qua `onState`). */
  restart(): void;
}

export function engineBanner(c: EngineConnection): EngineBanner {
  if (c.problem) return c.problem;
  if (c.state === 'down') return c.restarting ? 'restarting' : 'gave_up';
  return c.state === 'starting' && c.generation > 1 ? 'restarting' : null;
}

/** Giá trị hợp lệ mới hơn hoặc bằng bản đang có; sai dạng hay của lần mở engine cũ → giữ bản đang có. */
function next(current: EngineConnection, raw: unknown): EngineConnection {
  const parsed = EngineConnectionSchema.safeParse(raw);
  return parsed.success && parsed.data.generation >= current.generation ? parsed.data : current;
}

/** Cho nơi vẽ trước khi có `EngineProvider` (khung chờ lúc mở app); nơi khác dùng `useEngineConnection()`. */
export function useConnectionState(bridge: EngineConnectionBridge | null): EngineConnection {
  const [connection, setConnection] = useState<EngineConnection>(ALWAYS_READY);
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const apply = (raw: unknown): void => {
      if (alive) setConnection((c) => next(c, raw));
    };
    // Nghe trước rồi mới đọc: không lỡ lần đổi nào ở giữa.
    const off = bridge.onState(apply);
    bridge.state().then(apply, () => undefined);
    return () => {
      alive = false;
      off();
    };
  }, [bridge]);
  return connection;
}

const EngineConnectionContext = createContext<EngineConnectionView | null>(null);

export function EngineConnectionProvider({ bridge, children }: { bridge: EngineConnectionBridge | null; children: ReactNode }) {
  const connection = useConnectionState(bridge);
  const restart = useCallback(() => void bridge?.restart().catch(() => undefined), [bridge]);
  const value = useMemo<EngineConnectionView>(
    () => ({ connection, up: isEngineUp(connection), banner: engineBanner(connection), restart }),
    [connection, restart],
  );
  return <EngineConnectionContext.Provider value={value}>{children}</EngineConnectionContext.Provider>;
}

/** Kết nối engine hiện tại. Gọi ngoài `EngineProvider` là lỗi lập trình. */
export function useEngineConnection(): EngineConnectionView {
  const view = useContext(EngineConnectionContext);
  if (!view) throw new Error('useEngineConnection() outside <EngineProvider>');
  return view;
}

/**
 * Lần mở engine mà dữ liệu đang hiện đã đọc được: đang chạy → lần này; đang mở lại → lần trước (lần này chưa trả lời);
 * `down` → lần vừa chết.
 */
export function readGeneration(c: EngineConnection): number {
  return c.state === 'starting' && !isEngineUp(c) ? c.generation - 1 : c.generation;
}

/**
 * Gọi `onRecovered` một lần mỗi khi engine chạy lại sau khi bị ngắt (lần mở mới đã `ready`) kể từ lúc component mount:
 * nơi giữ dữ liệu ngoài cache truy vấn đọc lại (02 §11 "Mất kết nối engine"). Lặp `down` → `ready` cùng lần mở → không gọi.
 */
export function useEngineRecovered(onRecovered: () => void): void {
  const { connection } = useEngineConnection();
  const seen = useRef(readGeneration(connection));
  const latest = useRef(onRecovered);
  useEffect(() => {
    latest.current = onRecovered;
  });
  useEffect(() => {
    if (connection.state !== 'ready' || connection.generation <= seen.current) return;
    seen.current = connection.generation;
    latest.current();
  }, [connection]);
}
