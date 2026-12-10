// Khoá audit qua bridge desktop `window.aidev.audit` (F12 R12b, 01 §4) — không qua `EngineApi`. `vite dev` / test
// không có bridge: engine giả đặt bridge giả (`fake-audit.ts`) qua `setFallbackAuditBridge`.
import type { AidevBridge } from '../../engine/transport.ts';

export type AuditApi = AidevBridge['audit'];

let fallback: AuditApi | null = null;

/** Bridge giả khi không chạy trong desktop (dev, test). `null` = bỏ. */
export function setFallbackAuditBridge(bridge: AuditApi | null): void {
  fallback = bridge;
}

/** Bridge thật nếu có; không thì bridge giả; không có cả hai → `null` (UI báo "chỉ có trong app desktop"). */
export function getAuditBridge(): AuditApi | null {
  const real = typeof window === 'undefined' ? undefined : window.aidev?.audit;
  return real ?? fallback;
}
