// Người dùng đã chọn và sửa gì ở màn "Đăng lên PR". File riêng để nút mở màn không kéo theo phần soạn chữ.
/** Giữ khi đọc lại PR và khi đóng rồi mở lại hộp: GitHub từ chối thì không mất gì (AC-10-60). */
export interface Edits {
  /** Theo `pickKey` của `post-model.ts`. */
  picked: ReadonlyMap<string, boolean>;
  texts: ReadonlyMap<string, string>;
  summary: string;
  /** Commit cuối của PR mà người dùng đã đồng ý đăng dù nó có sau lúc review; PR đổi tiếp thì phải đồng ý lại. */
  allowed: string | null;
}
export const NO_EDITS: Edits = { picked: new Map(), texts: new Map(), summary: '', allowed: null };
