// Trạng thái khoá audit cho banner toàn app (F12 R12b, F13 R4b, T-16-17) qua bridge desktop `window.aidev.audit`
// (01 §4). Không có topic: đọc `state()` khi mở app, sau mỗi thao tác, và khi một command trả `audit_unavailable`.
// Không có bridge (vite dev, test không gắn) → không có banner.
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toApiError, type AidevBridge, type AuditBridgeState } from '../../engine/transport.ts';

export type AuditBridge = AidevBridge['audit'];

/** Lý do "Tạo khoá mới": bắt buộc, tối đa 500 ký tự sau khi bỏ khoảng trắng đầu cuối (F12 R12b, AC-12-42). */
export const RESET_REASON_MAX = 500;

export function auditBridge(): AuditBridge | null {
  const a = (globalThis as { aidev?: { audit?: Partial<AuditBridge> } }).aidev?.audit;
  return a && typeof a.state === 'function' && typeof a.resetKey === 'function' ? (a as AuditBridge) : null;
}

/** Lý do hợp lệ để gửi, hoặc `null` (rỗng / chỉ khoảng trắng / quá dài). */
export function resetReason(input: string): string | null {
  const reason = input.trim();
  return reason.length > 0 && reason.length <= RESET_REASON_MAX ? reason : null;
}

export interface AuditKeyApi {
  /** `null` khi chưa đọc được (chưa xong, không có bridge, hoặc lỗi đọc). */
  state: AuditBridgeState | null;
  refresh(): void;
  /** `resetKey(reason)` rồi cập nhật trạng thái; lỗi ném lại cho hộp thoại. */
  reset(reason: string): Promise<void>;
}

export function useAuditKey(): AuditKeyApi {
  const [state, setState] = useState<AuditBridgeState | null>(null);
  const live = useRef(true);
  const refresh = useCallback(() => {
    const bridge = auditBridge();
    if (!bridge) return;
    bridge.state().then(
      (s) => live.current && setState(s),
      () => undefined, // Không đọc được → giữ trạng thái cũ (không chặn app).
    );
  }, []);
  useEffect(() => {
    live.current = true;
    refresh();
    return () => {
      live.current = false;
    };
  }, [refresh]);
  const reset = useCallback(async (reason: string) => {
    const bridge = auditBridge();
    if (!bridge) return;
    const next = await bridge.resetKey(reason);
    if (live.current) setState(next);
  }, []);
  return { state, refresh, reset };
}

/**
 * Command (mutation TanStack Query) trả `audit_unavailable` (02 §13) → `onUnavailable` (khung mở Settings › Bảo mật,
 * đọc lại trạng thái khoá). Màn gọi `engine.call` trực tiếp ngoài mutation thì tự xử lý lỗi đó.
 */
export function useAuditUnavailableListener(onUnavailable: () => void): void {
  const client = useQueryClient();
  const cb = useRef(onUnavailable);
  cb.current = onUnavailable;
  useEffect(
    () =>
      client.getMutationCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'error') return;
        if (toApiError(event.action.error).code === 'audit_unavailable') cb.current();
      }),
    [client],
  );
}
