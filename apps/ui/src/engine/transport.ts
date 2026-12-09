// Cổng renderer ↔ engine. Renderer KHÔNG tự khai báo tên lệnh, schema hay topic (01 §3.1: Engine API chỉ nằm
// trong `@aidev/contracts`). File này chỉ giữ chỗ cho kiểu, tới khi `contracts/api` merge.
//
// TODO(M0 — phiên điều phối nối khi N-a merge T-04-01 / T-04-07):
//   - `call` → `call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>>`
//   - `subscribe` → `subscribe(topic: Topic, cb: (events: TopicEvent[]) => void): () => void`
//   - `EngineCallError` → dựng từ `ApiError` của contracts (02 §13: `code`, `reason`, `fieldErrors`, …)
//   - Kiểu `window.aidev` → `AidevBridge` (F16 plan §2) từ nơi phiên điều phối chọn (contracts).

/** Tối thiểu mà renderer cần từ engine: gọi command / query và nhận push theo topic. */
export interface EngineTransport {
  call(name: string, input: unknown): Promise<unknown>;
  /** Trả hàm huỷ đăng ký. Engine gộp event (≤ 10 lần/s, NFR-03) nên `cb` nhận một mảng. */
  subscribe(topic: string, cb: (events: readonly unknown[]) => void): () => void;
}

/**
 * Lỗi engine trả về. UI hiển thị theo `code` / `reason` qua i18n, không hiển thị `message` (đã che secret,
 * chỉ để log).
 */
export class EngineCallError extends Error {
  readonly code: string;
  readonly reason: string | undefined;

  constructor(code: string, message: string, reason?: string) {
    super(message);
    this.name = 'EngineCallError';
    this.code = code;
    this.reason = reason;
  }
}

/** Bridge preload của desktop (T-16-02). TODO(M0): thay bằng kiểu `AidevBridge` thật. */
export interface AidevBridgeLike extends EngineTransport {
  dialog?: { pickFolder(): Promise<string | null> };
}

declare global {
  interface Window {
    aidev?: AidevBridgeLike;
  }
}
