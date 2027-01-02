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
  /** send(sessionId): mở cửa sổ phụ cho session (F16 R12, T-16-11). */
  openSession: 'aidev:window.openSession',
  /** send(projectId): mở cửa sổ của project, đã mở thì đưa lên trước (F16 R23, T-16-40). */
  openProject: 'aidev:window.openProject',
  /** send(target?): đưa cửa sổ của project trong target, không có thì cửa sổ chính, lên trước rồi điều hướng (F16 R7, R8, R26). */
  focusMain: 'aidev:window.focusMain',
  /** send(total, byProject): số bản nháp chưa lưu của cửa sổ này vừa đổi, `byProject` là số theo id project (F12 R25, T-16-48, T-12-57). */
  drafts: 'aidev:window.drafts',
  /** invoke(projectId) → BridgeResult<number>: số bản nháp của project ở các cửa sổ khác cửa sổ đang hỏi (F12 R25). */
  projectDrafts: 'aidev:window.projectDrafts',
  /** send(report): một vùng giao diện ném lỗi lúc vẽ, main ghi log (T-12-72). */
  renderError: 'aidev:window.renderError',
  /** send(): cửa sổ này đã vẽ xong màn hình thật lần đầu, không tính khung chờ (T-16-71). */
  rendered: 'aidev:window.rendered',
  /** send(): tải lại trang của cửa sổ đang gửi. Trang không tự tải lại được vì main chặn `will-navigate`. */
  reload: 'aidev:window.reload',
  /** main → renderer cửa sổ chính hoặc cửa sổ project: (target `{screen, location?}`). */
  navigate: 'aidev:navigate',
  /** main → renderer: ('settings' | 'projects') vừa đổi ở cửa sổ khác, đọc lại (F16 R25). */
  changed: 'aidev:changed',
  /** invoke() → BridgeResult<AuditState> (01 §4, F12 R12b, T-16-12). Không bao giờ chứa vật liệu khoá. */
  auditState: 'aidev:audit.state',
  /** invoke() → BridgeResult<AuditState>. */
  auditRotateKey: 'aidev:audit.rotateKey',
  /** invoke(reason) → BridgeResult<AuditState>. */
  auditResetKey: 'aidev:audit.resetKey',
  /** invoke(url) → BridgeResult<void>: main chỉ mở `https:` (F01 Q4, T-01-12). */
  openExternal: 'aidev:shell.openExternal',
  /** invoke(sessionId) → BridgeResult<void>: main tự suy đường dẫn worktree. */
  openSessionFolder: 'aidev:shell.openSessionFolder',
  /** invoke() → BridgeResult<void>: thư mục giấy phép thư viện của bản cài (T-16-59). */
  openLicenses: 'aidev:shell.openLicenses',
  /** main → MỌI renderer: `EngineConnection` mỗi lần kết nối engine đổi (01 §4, F16 R29, T-04-35). */
  engineState: 'aidev:engine.state',
  /** invoke() → BridgeResult<EngineConnection>. */
  engineStateGet: 'aidev:engine.stateGet',
  /** invoke() → BridgeResult<boolean>: nút "Thử lại"; `false` = engine không ở trạng thái chờ thử lại. */
  engineRestart: 'aidev:engine.restart',
} as const;

/** Kết quả `call` qua IPC: lỗi đi dạng dữ liệu vì instance `ApiFailure` mất class khi qua IPC / contextBridge. */
export type CallResult = BridgeResult<unknown>;

export type BridgeResult<T> =
  | { ok: true; output: T }
  | { ok: false; error: { code: string; message: string; [k: string]: unknown } };

/** Hệ điều hành mà giao diện biết, chỉ để chọn chữ (T-16-83). */
export type SystemName = 'windows' | 'linux';

const SYSTEM_ARG = '--aidev-system=';

/** Tham số main gắn vào trang của mỗi cửa sổ; preload đọc lại bằng `systemFromArgs`. */
export const systemArg = (system: SystemName): string => `${SYSTEM_ARG}${system}`;
export const systemFromArgs = (argv: readonly string[]): SystemName => (argv.includes(systemArg('linux')) ? 'linux' : 'windows');
