// Tìm đường dẫn file của repo trong câu người dùng gõ hay dán (F05 R13; T-05-50, T-05-68).
import { REPO_OUTLINE_LIMITS } from '@aidev/contracts';

/** Chữ còn nối tiếp đường dẫn: `a.md` trong `docs/a.md` hay `a.md.bak` là file khác. Chữ tiếng Nhật viết liền và dấu câu thì không phải. */
const BEFORE = /[\w./-]$/;
const AFTER = /^(?:[\w/-]|\.\w)/;
const blank = (s: string) => '\0'.repeat(s.length);

/** `\` thành `/`, xoá `./` và thư mục gốc của project ở đầu đường dẫn. Giữ nguyên độ dài, để còn biết vị trí trong câu. */
export function plain(text: string, root: string | undefined): string {
  const slashed = text.replaceAll('\\', '/');
  const base = root?.replaceAll('\\', '/').replace(/\/+$/, '');
  const inRepo = base ? slashed.replace(new RegExp(`(?<![\\w./-])${base.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')}/`, 'gi'), blank) : slashed;
  return inRepo.replace(/(?<![\w./-])(?:\.\/)+/g, blank);
}

/** Chữ thường, giữ nguyên độ dài: vài chữ hoa đổi sang chữ thường thì dài ra. */
export const foldCase = (s: string): string => s.replace(/\p{Lu}/gu, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c));

/**
 * File có đường dẫn đứng riêng trong câu (đã qua `plain`), theo thứ tự nhắc tới, và phần câu còn lại. Đường dẫn dài xét trước, vì tên có
 * dấu cách có thể chứa tên khác.
 */
export function scan(text: string, paths: readonly string[], fold = (s: string) => s): { paths: readonly string[]; rest: string } {
  const found: { path: string; at: number }[] = [];
  const all = fold(text);
  let [rest, left] = [all, text];
  for (const path of paths.filter((p) => all.includes(fold(p))).toSorted((a, b) => b.length - a.length)) {
    const want = fold(path);
    let first = -1;
    for (let at = rest.indexOf(want); at >= 0; at = rest.indexOf(want, at + 1)) {
      if (BEFORE.test(rest.slice(Math.max(0, at - 1), at)) || AFTER.test(rest.slice(at + want.length, at + want.length + 2))) continue;
      if (first < 0) first = at;
      const cut = (s: string) => s.slice(0, at) + blank(want) + s.slice(at + want.length);
      [rest, left] = [cut(rest), cut(left)];
    }
    if (first >= 0) found.push({ path, at: first });
  }
  return { paths: found.sort((a, b) => a.at - b.at).map((f) => f.path).slice(0, REPO_OUTLINE_LIMITS.pick), rest: left };
}

export const namedIn = (text: string, paths: readonly string[], root?: string): readonly string[] => scan(plain(text, root), paths).paths;
