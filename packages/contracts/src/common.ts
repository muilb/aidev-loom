// Kiểu dùng chung giữa agent provider (02 §5) và decision provider (02 §5b).

/** Trạng thái đăng nhập / khoá của một provider. Kiểm không tốn token. */
export interface AuthStatus {
  state: 'ok' | 'missing' | 'invalid' | 'unknown';
  method?: 'cli-login' | 'env-key';
  /** Thông tin hiển thị (đã che secret), ví dụ gợi ý đăng nhập. */
  detail?: string;
}
