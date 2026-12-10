// Cổng renderer ↔ engine. Kiểu lấy nguyên từ `@aidev/contracts` (01 §3.1: Engine API chỉ nằm trong contracts);
// file này KHÔNG khai báo tên lệnh, schema hay topic.
import { ApiErrorSchema, ApiFailure, apiError, type ApiError, type EngineApi } from '@aidev/contracts';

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
   * Cửa sổ phụ (F16 R12, T-16-11): "Mở trong cửa sổ mới" của một session. Main mở `index.html?window=session&sessionId=<id>`;
   * renderer ở chế độ đó chỉ vẽ khung chính của session + thanh trạng thái. Đã mở → đưa cửa sổ đó lên trước.
   */
  window: {
    openSession(sessionId: string): void;
    /**
     * Từ cửa sổ phụ (F16 R7/R8): đưa cửa sổ chính lên trước (kể cả đang ẩn / thu nhỏ); có `target` thì cửa sổ chính
     * nhận nó qua `onNavigate`. Target sai dạng → main bỏ qua cả lệnh.
     */
    focusMain(target?: NavigateTarget): void;
    /** Cửa sổ chính nghe điều hướng từ main (target đã kiểm) rồi gọi `navigate(screen, location)`. Trả hàm huỷ. */
    onNavigate(cb: (target: NavigateTarget) => void): () => void;
  };
}

/**
 * Đích điều hướng giữa cửa sổ (`focusMain` / `onNavigate`). `screen`: id màn trong `screens/registry.ts`
 * (`^[a-z][A-Za-z0-9]{0,31}$`). `location`: tối đa 20 khoá `^[A-Za-z][A-Za-z0-9_]{0,31}$`, giá trị chuỗi (≤ 500 ký tự),
 * số hữu hạn, boolean hoặc null — vd. `{ screen: 'sessions', location: { sessionId } }`.
 */
export interface NavigateTarget {
  screen: string;
  location?: Record<string, string | number | boolean | null>;
}

declare global {
  interface Window {
    aidev?: AidevBridge;
  }
}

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
