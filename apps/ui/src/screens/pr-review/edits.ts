// Người dùng đã chọn và sửa gì ở màn "Đăng lên PR". File riêng để nút mở màn không kéo theo phần soạn chữ.
/** Giữ khi đọc lại PR và khi đóng rồi mở lại hộp: GitHub từ chối thì không mất gì (AC-10-60). */
export interface Edits {
  /** Theo `pickKey` của `post-model.ts`. */
  picked: ReadonlyMap<string, boolean>;
  texts: ReadonlyMap<string, string>;
  summary: string;
  /** Số commit mới người dùng đã đồng ý đăng dù có; thêm commit nữa thì phải đồng ý lại. */
  allowed: number;
}
export const NO_EDITS: Edits = { picked: new Map(), texts: new Map(), summary: '', allowed: 0 };
