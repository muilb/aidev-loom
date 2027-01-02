// Cổng renderer ↔ engine. Kiểu lấy nguyên từ `@aidev/contracts` (01 §3.1: Engine API chỉ nằm trong contracts);
// file này KHÔNG khai báo tên lệnh, schema hay topic.
import {
  ApiErrorSchema, ApiFailure, ENGINE_UNAVAILABLE, apiError, type ApiError, type AuditKeyStatus, type EngineApi, type EngineConnection,
} from '@aidev/contracts';

/** Renderer nói chuyện với engine qua đúng `EngineApi` (preload desktop, engine giả, hoặc client headless). */
export type EngineTransport = EngineApi;

/**
 * Bridge preload của desktop (`window.aidev`, apps/desktop/src/preload, T-16-02, F16 plan §2): `EngineApi` + hộp
 * thoại chọn thư mục (README phase1 Q7). `dialog` là API riêng của desktop, không thuộc Engine API nên không nằm
 * trong contracts. Lỗi của `call` tới dạng `{ error: ApiError }` (xem `toApiError`).
 */
export interface AidevBridge extends EngineApi {
  /** Hộp thoại chọn thư mục của hệ điều hành; `null` khi người dùng huỷ. */
  dialog: { pickFolder(): Promise<string | null> };
  /**
   * Khoá audit (01 §4, F12 R12b, T-16-12): main xử lý safeStorage. Lỗi tới dạng `{ error: ApiError }`
   * (`conflict` + `reason: 'audit_state'` khi trạng thái không cho phép; `conflict` + `reason: 'engine_unavailable'` khi
   * engine không chạy; `invalid_input` khi lý do sai dạng).
   */
  audit: {
    /** Không bao giờ chứa vật liệu khoá. Đọc khi mở app và sau mỗi thao tác (không có topic riêng). */
    state(): Promise<AuditBridgeState>;
    /** Chỉ khi `status === 'ok'`: thêm khoá mới, engine ghi `key_rotated`. */
    rotateKey(): Promise<AuditBridgeState>;
    /**
     * Chỉ khi `status === 'active_key_lost'` (AC-12-42). `reason`: văn bản tự do người dùng nhập, không rỗng sau khi bỏ
     * khoảng trắng, tối đa 500 ký tự; ghi nguyên văn vào `key_reset.reason`. Sai dạng → `invalid_input` + `reason: 'reset_reason'`.
     */
    resetKey(reason: string): Promise<AuditBridgeState>;
  };
  /**
   * Cửa sổ phụ (F16 R12, T-16-11): "Mở trong cửa sổ mới" của một session. Main mở `index.html?window=session&sessionId=<id>`;
   * renderer ở chế độ đó chỉ vẽ khung chính của session + thanh trạng thái. Đã mở → đưa cửa sổ đó lên trước.
   */
  window: {
    openSession(sessionId: string): void;
    /** Mở cửa sổ của một project (F16 R23); đã mở → đưa cửa sổ đó lên trước. */
    openProject?(projectId: string): void;
    /**
     * Đưa cửa sổ làm việc lên trước (kể cả đang ẩn / thu nhỏ); có `target` thì cửa sổ đó nhận nó qua `onNavigate`. Đích là
     * cửa sổ riêng của `target.projectId` nếu đang mở và không phải màn Settings, còn lại là cửa sổ chính (F16 R24, R26).
     * Target sai dạng → main bỏ qua cả lệnh.
     */
    focusMain(target?: NavigateTarget): void;
    /** Cửa sổ chính và cửa sổ project nghe điều hướng từ main (target đã kiểm) rồi mở màn / vị trí / đích. Trả hàm huỷ. */
    onNavigate(cb: (target: NavigateTarget) => void): () => void;
    /** Cửa sổ khác vừa đổi cài đặt hoặc dữ liệu project (F16 R25). Trả hàm huỷ. */
    onChanged?(cb: (what: 'settings' | 'projects') => void): () => void;
    /** Số bản nháp chưa lưu của cửa sổ này, `byProject` theo id project; main hỏi trước khi đóng hẳn cửa sổ hoặc thoát app (F12 R25). */
    reportDrafts?(total: number, byProject: Record<string, number>): void;
    /** Số bản nháp mất ở các cửa sổ khác khi gỡ project, không tính cửa sổ này (F12 R25). */
    projectDrafts?(projectId: string): Promise<number>;
    /** Thư mục dữ liệu mà app không đặt được quyền riêng; `null` = không có gì phải báo (F16 R33). */
    dataDirNotPrivate?(): Promise<string | null>;
    /** Màn hình thật đã vẽ xong lần đầu: main ghi mốc thời gian mở app (T-16-71). */
    reportRendered?(): void;
    /** Một vùng giao diện ném lỗi lúc vẽ: main cắt ngắn, che khoá rồi ghi log (T-12-72). */
    reportRenderError?(report: { area: string; name: string; message: string; stack: string; componentStack: string }): void;
    /** Tải lại trang của cửa sổ này; bản nháp chưa lưu mất. */
    reload?(): void;
  };
  /**
   * Mở bằng hệ điều hành (F01 plan §4 Q4, T-01-12; dùng chung với F03 R1c và F10 §5). Main kiểm lại đầu vào. Lỗi trả dạng
   * dữ liệu, KHÔNG ném: `invalid_input` (`url_not_allowed`, `session_id`), `not_found` (`no_worktree`, `worktree_missing`),
   * `conflict` (`worktree_invalid`), `internal` (`open_failed`), hoặc lỗi của `session.get`.
   */
  shell: {
    /** Chỉ `https://`, không kèm thông tin đăng nhập. */
    openExternal(url: string): Promise<ShellResult>;
    /** Thư mục worktree của session; đường dẫn do main suy, renderer chỉ gửi id. */
    openSessionFolder(sessionId: string): Promise<ShellResult>;
    /** Thư mục giấy phép thư viện của bản cài (T-16-59). */
    openLicenses(): Promise<ShellResult>;
  };
  /** Kết nối tới engine (01 §4, F16 R29, T-04-35): main báo khi engine thoát và khi đã chạy lại. */
  engine: EngineConnectionBridge;
}

/**
 * Bridge kết nối engine (`window.aidev.engine`). Giá trị tới chưa validate (preload không import contracts): đọc bằng
 * `EngineConnectionSchema`. Engine giả của dev / test cài cùng giao diện để giả lập engine chết.
 */
export interface EngineConnectionBridge {
  state(): Promise<unknown>;
  onState(cb: (c: unknown) => void): () => void;
  /** Nút "Thử lại": `false` = engine không ở trạng thái chờ thử lại. */
  restart(): Promise<unknown>;
}

/** Bridge kết nối của transport (desktop, engine giả); `null` = không có (client headless): coi như engine luôn chạy. */
export function connectionBridge(t: EngineTransport): EngineConnectionBridge | null {
  const b = (t as { engine?: Partial<EngineConnectionBridge> }).engine;
  return b && typeof b.state === 'function' && typeof b.onState === 'function' && typeof b.restart === 'function'
    ? (b as EngineConnectionBridge)
    : null;
}

/** Trạng thái khi không có bridge kết nối: một engine, luôn chạy. */
export const ALWAYS_READY: EngineConnection = { state: 'ready', generation: 1 };

export type ShellResult = { ok: true } | { ok: false; error: ApiError };

/** Kết quả `window.aidev.audit.state()` (01 §4). `status` dùng chung bộ tên `AuditKeyStatus` với kênh main ⇄ engine. */
export interface AuditBridgeState {
  status: AuditKeyStatus;
  activeKeyId?: string;
  /** ISO-8601. */
  createdAt?: string;
  keyCount: number;
}

/**
 * Đích điều hướng giữa cửa sổ (`focusMain` / `onNavigate`). `screen`: id màn trong `screens/registry.ts`
 * (`^[a-z][A-Za-z0-9]{0,31}$`). `location`: chuỗi như `navigate(screen, location?)` / `useScreenLocation()` hiểu
 * (sessionId, projectId, danh mục Settings…), khớp `^[A-Za-z0-9_-]{1,64}$` — vd. `{ screen: 'sessions', location: sessionId }`.
 * `target`: chỗ cần tới trong màn (`ScreenTarget` của khung: thẻ approval, provider, thẻ ở Bảng việc); `projectId`: project của session để
 * mở như bấm trong cây (F16 R5). Cùng dạng với `location`. Thông báo OS (F16 R11, T-16-33) gửi đủ cả bốn.
 */
export interface NavigateTarget {
  screen: string;
  location?: string;
  target?: { kind: 'approval' | 'provider' | 'card' | 'draft'; id: string };
  projectId?: string;
}

declare global {
  interface Window {
    aidev?: AidevBridge;
  }
}

/** Phần `window` của bridge; vite dev không có, bản preload cũ và stub test có thể thiếu vài hàm. */
export const windowBridge = (): Partial<AidevBridge['window']> | undefined =>
  (globalThis as { aidev?: { window?: Partial<AidevBridge['window']> } }).aidev?.window;

/**
 * `ApiError` (02 §13) từ một lời gọi bị từ chối. UI hiển thị theo `code` / `reason` qua i18n, không hiển thị
 * `message` (đã che secret, chỉ để log).
 *
 * Qua `contextBridge` instance `ApiFailure` mất class, nên chấp nhận cả object `{ error: ApiError }` đúng schema.
 * Mọi thứ khác (lỗi lập trình, mất kết nối) → `internal`.
 */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiFailure) return err.error;
  if (typeof err === 'object' && err !== null && 'error' in err) {
    const parsed = ApiErrorSchema.safeParse((err as { error: unknown }).error);
    if (parsed.success) return parsed.data;
  }
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 4000);
  return apiError('internal', message, { reason: 'client_error' });
}

/** Lời gọi bị từ chối vì engine không chạy (02 §13 `reason: engine_unavailable`), không phải lỗi của chính thao tác. */
export function isEngineUnavailable(err: unknown): boolean {
  return toApiError(err).reason === ENGINE_UNAVAILABLE;
}
