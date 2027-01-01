// Người dùng đã chọn và sửa gì ở màn "Đăng lên PR".
/** Giữ khi đọc lại PR và khi đóng rồi mở lại hộp: GitHub từ chối thì không mất gì (AC-10-60). */
export interface Edits {
  /** Theo `pickKey` của `post-model.ts`. */
  picked: ReadonlyMap<string, boolean>;
  texts: ReadonlyMap<string, string>;
  summary: string;
  /** "Lời của bạn" ở lần đã gửi mà chưa chắc đã lên PR; lần bấm bị từ chối không tính. */
  sent: string | null;
  /** Commit cuối của PR mà người dùng đã đồng ý đăng dù nó có sau lúc review; PR đổi tiếp thì phải đồng ý lại. */
  allowed: string | null;
}
export const NO_EDITS: Edits = { picked: new Map(), texts: new Map(), summary: '', sent: null, allowed: null };
/** "Kiểm tra lại" thấy bản lần trước đã lên PR: lời đã đăng thì xoá, chữ sửa sau lần gửi đó thì chưa đăng nên giữ. */
export const afterFound = (e: Edits): Edits => (e.summary === e.sent ? { ...e, summary: '', sent: null } : { ...e, sent: null });
