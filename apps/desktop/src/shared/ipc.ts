// Kênh IPC renderer ⇄ main của bridge `window.aidev` (T-16-02, F16 plan §2). Preload và main dùng chung bảng này.
// Renderer không thấy kênh: chỉ thấy `window.aidev` (contextBridge). Engine API thật đi main ⇄ engine qua MessagePort.

export const IPC = {
  /** invoke(name, input) → CallResult. */
  call: 'aidev:call',
  /** send(topic): cửa sổ này cần push của topic. */
  subscribe: 'aidev:subscribe',
  /** send(topic): cửa sổ này thôi nghe topic. */
  unsubscribe: 'aidev:unsubscribe',
  /** main → renderer: (topic, events). */
  push: 'aidev:push',
  /** invoke() → string | null (README Phase 1 §8 Q7). */
  pickFolder: 'aidev:dialog.pickFolder',
  /** invoke() → BridgeResult<AuditState> (01 §4, F12 R12b, T-16-12). Không bao giờ chứa vật liệu khoá. */
  auditState: 'aidev:audit.state',
  /** invoke() → BridgeResult<AuditState>. */
  auditRotateKey: 'aidev:audit.rotateKey',
  /** invoke(reason) → BridgeResult<AuditState>. */
  auditResetKey: 'aidev:audit.resetKey',
} as const;

/** Kết quả `call` qua IPC: lỗi đi dạng dữ liệu vì instance `ApiFailure` mất class khi qua IPC / contextBridge. */
export type CallResult = BridgeResult<unknown>;

export type BridgeResult<T> =
  | { ok: true; output: T }
  | { ok: false; error: { code: string; message: string; [k: string]: unknown } };
