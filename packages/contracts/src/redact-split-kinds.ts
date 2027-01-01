// Bảng các loại khoá có tiền tố rõ cho `redact-split.ts`, và cách nhận ra mảnh trông như chữ thường. Thêm loại khoá: thêm một dòng ở `KINDS`.

export interface Kind {
  /** Tiền tố, mỗi phần tử một ký tự. */
  lead: readonly string[];
  /** Ký tự của phần sau tiền tố. */
  body: string;
  /** Độ dài phần sau tiền tố của khoá thật. `exact`: loại này luôn dài đúng chừng đó; không thì là trần. */
  full: number;
  exact?: true;
  /** Các độ dài hay gặp của loại không có `exact`: mảnh kết thúc đúng ở đó thì được nhận, dù trông như chữ thường. Có `parts`: độ dài phần cuối. */
  usual?: readonly number[];
  /** Phần sau tiền tố phải khớp mẫu này mới là khoá. */
  whole: RegExp;
  /** Số phần ngăn bằng dấu chấm. */
  parts?: number;
  /** Mảnh trông như chữ thường, khi `isWord` quá rộng với loại này. */
  word?: RegExp;
  /** Tiền tố gần như không có trong câu: đủ đúng độ dài là nhận, không cần trộn chữ với số. */
  rare?: true;
}

const lead = (text: string): string[] => text.split('');
const HEX = '0-9a-fA-F';
export const KINDS: readonly Kind[] = [
  { lead: ['g', 'h', '[pousr]', '_'], body: 'A-Za-z0-9', full: 36, exact: true, whole: /^.{20}/ },
  { lead: lead('github_pat_'), body: 'A-Za-z0-9_', full: 82, exact: true, whole: /^.{20}/ },
  { lead: lead('glpat-'), body: 'A-Za-z0-9_.-', full: 64, usual: [20, 40], whole: /^.{20}/ },
  // Loại cũ chung tiền tố `sk-` đứng sau các loại có tên riêng.
  ...[['ant', 101], ['proj', 156], ['svcacct', 156], ['admin', 156]].map(([name, usual]): Kind => ({ lead: lead(`sk-${name}-`), body: 'A-Za-z0-9_-', full: 170, usual: [Number(usual)], whole: /^.{20}/ })),
  { lead: lead('sk-'), body: 'A-Za-z0-9', full: 48, exact: true, whole: /^.{40}/ },
  ...['live', 'test'].map((name): Kind => ({ lead: ['[sr]', ...lead(`k_${name}_`)], body: 'A-Za-z0-9', full: 99, usual: [24, 99], whole: /^.{24}/ })),
  { lead: lead('whsec_'), body: 'A-Za-z0-9+/=', full: 64, usual: [32, 44], whole: /^.{24}/ },
  { lead: lead('npm_'), body: 'A-Za-z0-9', full: 36, exact: true, whole: /^.{36}/ },
  { lead: lead('AIza'), body: 'A-Za-z0-9_-', full: 35, exact: true, whole: /^.{35}/ },
  { lead: lead('GOCSPX-'), body: 'A-Za-z0-9_-', full: 28, exact: true, whole: /^.{28}/ },
  { lead: ['x', 'o', 'x', '[abprs]', '-'], body: 'A-Za-z0-9-', full: 100, usual: [49, 50, 51, 52], whole: /^.{16}/, word: /^(?:[A-Z]?[a-z]+(?:[A-Z][a-z]+)*|[A-Z]{3,})$/ },
  { lead: lead('AKIA'), body: 'A-Z0-9', full: 16, exact: true, whole: /^.{16}/, word: /^[A-Z]{3,}$/, rare: true },
  { lead: ['[aA]', '[iI]', '[dD]', '[sS]', '[tT]', '_'], body: HEX, full: 64, exact: true, whole: /^.{64}/, word: /^[a-fA-F]{3,}$/ },
  { lead: lead('eyJ'), body: 'A-Za-z0-9_.-', full: 4_096, parts: 3, usual: [43, 64, 86, 128, 342, 512, 683], whole: /^[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/ },
];

const WORD_PART = /^(?:(?:[A-Z]?[a-z]*(?:[A-Z][a-z]+)*|[A-Z]+)(?:\d{1,3}[a-z]?)?|\d{1,8})$/;
/** Mã commit, mã băm, UUID. */
const isHash = (part: string): boolean => /^(?:[0-9a-f]{7,64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(part) && !/[a-f].*[A-F]|[A-F].*[a-f]/.test(part);
/** Từ, tên kiểu `camelCase`, `gạch-nối`, số, phiên bản, ngày, mã băm: những thứ hay đứng sau một khoá trong câu. */
const isWord = (part: string): boolean => isHash(part) || part.split(/[-_.]+/).every((p) => WORD_PART.test(p));
/** Mảnh của khoá loại `k` trông như chữ thường. `after`: khoá đã đủ dài, phần sau là chữ của câu. */
export function readsAsText(k: Kind, part: string, after: boolean): boolean {
  if (k.word === undefined || after) return isWord(part);
  return k.word.test(part) || (k.exact === undefined && /[a-f]/i.test(part) && isHash(part));
}
/**
 * Các mảnh ghép lại có phải khoá thật không: trộn ít nhất hai loại trong chữ thường, chữ hoa, số, và phần lớn không đọc như chữ thường (`words` ký tự).
 * `shaped`: dài đúng cỡ của loại đó hay gồm các cụm đều nhau, nên chỉ cần không phải toàn chữ thường.
 */
export function looksReal(k: Kind, body: string, words: number, shaped: boolean): boolean {
  if (!k.whole.test(body)) return false;
  if (shaped && k.rare && body.length === k.full) return true;
  const mixed = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(body)).length >= 2;
  return mixed && (words * 2 <= body.length || (shaped && words < body.length));
}
