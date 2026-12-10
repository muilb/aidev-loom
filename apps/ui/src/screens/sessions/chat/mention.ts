// `@` gợi ý đường dẫn file (F04 R4): tìm đoạn `@prefix` ngay trước con trỏ và thay bằng đường dẫn đã chọn.
// Chỉ chèn đường dẫn (agent tự đọc); thư mục giữ `@` để gợi ý tiếp bên trong.

export interface Mention {
  /** Vị trí ký tự `@`. */
  start: number;
  /** Phần đã gõ sau `@` tới con trỏ. */
  prefix: string;
}

/** `@` đầu dòng / sau khoảng trắng, từ `@` tới con trỏ không có khoảng trắng → đang gõ đường dẫn. */
export function activeMention(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before.charAt(at - 1))) return null;
  const prefix = before.slice(at + 1);
  if (/\s/.test(prefix)) return null;
  return { start: at, prefix };
}

export interface Inserted {
  text: string;
  caret: number;
  /** Còn gợi ý tiếp (đã chọn thư mục). */
  keepOpen: boolean;
}

export function insertPath(text: string, m: Mention, caret: number, item: { path: string; kind: 'file' | 'dir' }): Inserted {
  const clean = item.path.replace(/\/+$/, '');
  const ins = item.kind === 'dir' ? `@${clean}/` : `${clean} `;
  const next = text.slice(0, m.start) + ins + text.slice(caret);
  return { text: next, caret: m.start + ins.length, keepOpen: item.kind === 'dir' };
}
