// Mã task của bảng việc (`docs/v2/features/*/tasks.md`) trong tiêu đề PR. Nơi khai duy nhất: công cụ chấm mức và Approver cùng dùng.
/** Hai hoặc ba chữ số cuối: T-17-99, T-17-100. */
const TASK_ID = /\bT-\d{2}-\d{2,3}\b/;

/** Mã task đầu tiên trong tiêu đề; không có thì `undefined`. */
export function taskIdFromTitle(title: string): string | undefined {
  return TASK_ID.exec(title)?.[0];
}
