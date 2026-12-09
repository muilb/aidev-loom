// Kiểu dùng chung giữa agent provider (02 §5) và decision provider (02 §5b).

/** Trạng thái đăng nhập / khoá của một provider. Kiểm không tốn token. */
export interface AuthStatus {
  state: 'ok' | 'missing' | 'invalid' | 'unknown';
  method?: 'cli-login' | 'env-key';
  /** Thông tin hiển thị (đã che secret), ví dụ gợi ý đăng nhập. */
  detail?: string;
}

/**
 * Tập con cấu trúc của `AbortSignal`: `contracts` dùng chung cho UI (DOM) và engine (Node) và không kéo type
 * của môi trường nào. `AbortSignal` thật gán được vào đây. Dùng chung cho agent provider (02 §5) và decision provider (02 §5b).
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}
