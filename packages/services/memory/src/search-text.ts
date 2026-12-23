// Chữ dùng để tìm (F15 R9; T-15-05): gộp chữ ở cả index lẫn truy vấn, và tách từ khoá của câu hỏi. Kết quả tất định, không dựa
// vào bộ tách từ của ICU (khác nhau giữa Node và Electron).

/** Trần của một câu hỏi: từ khoá ≥ 3 ký tự, từ khoá ngắn (mỗi từ ngắn là một lần quét `LIKE`). */
const LONG_TERMS = 64;
const SHORT_TERMS = 8;

/**
 * Bỏ dấu, `đ/Đ` → `d`, chữ thường, chữ toàn độ rộng / nửa độ rộng của tiếng Nhật về dạng thường, bỏ ký tự ẩn và ký tự điều khiển
 * (`NUL` làm tokenizer dừng giữa chừng). Tokenizer `trigram remove_diacritics 1` đã tự bỏ dấu nhưng không đổi `đ`; `LIKE` thì
 * không bỏ dấu, nên gộp sẵn ở đây để hai đường tìm cho cùng kết quả. Dấu đục của kana (が) giữ nguyên.
 */
export const foldText = (s: string): string =>
  s.normalize('NFKD').replace(/[\u0300-\u036f\p{Cf}]/gu, '').normalize('NFKC').toLowerCase().replace(/đ/g, 'd').replace(/\p{Cc}/gu, ' ');

const CJK = '\\p{sc=Han}\\p{sc=Katakana}\\p{sc=Hiragana}\\p{sc=Hangul}ー';
const RUNS = new RegExp(`[\\p{sc=Han}]+|[\\p{sc=Katakana}ー]+|[\\p{sc=Hiragana}]+|[\\p{sc=Hangul}]+|(?:(?![${CJK}])[\\p{L}\\p{M}\\p{N}_])+`, 'gu');
const HAS_CJK = new RegExp(`[${CJK}]`, 'u');
const HAN = /^\p{sc=Han}/u;
const HIRAGANA = /^\p{sc=Hiragana}/u;
const WORD = /[\p{L}\p{N}_]/u;

export interface SearchTerms {
  /** ≥ 3 ký tự: tìm bằng FTS. */
  long: string[];
  /** 1–2 ký tự: tìm bằng `LIKE`. */
  short: string[];
}

const windows = (chars: readonly string[], n: number): string[] => chars.slice(0, Math.max(0, chars.length - n + 1)).map((_, i) => chars.slice(i, i + n).join(''));

/**
 * Từ khoá của câu hỏi (đã qua `foldText`), không trùng, theo thứ tự xuất hiện. Tiếng Nhật không có khoảng trắng: tách theo loại chữ; dãy
 * kanji dài là từ ghép nên lấy mọi đoạn 3 ký tự, và đoạn 2 ký tự (認証処理 → 認証). Hiragana phần lớn là trợ từ: chỉ dùng khi câu
 * hỏi không có gì khác.
 */
export function searchTerms(folded: string): SearchTerms {
  const [long, short, pairs, kana] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>()];
  for (const [run] of folded.matchAll(RUNS)) {
    const chars = [...run];
    if (HIRAGANA.test(run)) kana.add(run);
    else if (HAN.test(run) && chars.length > 3) {
      for (const w of windows(chars, 3)) long.add(w);
      for (const w of windows(chars, 2)) pairs.add(w);
    } else if (chars.length >= 3) long.add(run);
    // Một chữ cái Latin hay một chữ số có ở mọi mục.
    else if (chars.length === 2 || HAS_CJK.test(run)) short.add(run);
  }
  if (long.size + short.size === 0) for (const k of kana) ([...k].length >= 3 ? long : short).add(k);
  return { long: [...long].slice(0, LONG_TERMS), short: [...new Set([...short, ...pairs])].slice(0, SHORT_TERMS) };
}

/** Biểu thức `MATCH`: mỗi từ khoá là một chuỗi trong ngoặc kép, nên `OR`, `NEAR`, `*`, `:`… của người dùng không thành cú pháp. */
export const matchExpr = (terms: readonly string[]): string => terms.map((t) => `"${t.replaceAll('"', '""')}"`).join(' OR ');

/** Mẫu `LIKE … ESCAPE '\'`. */
export const likePattern = (term: string): string => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * Số lần `term` có trong `text` (cả hai đã gộp chữ). `whole`: phải đứng riêng thành từ; chữ Nhật / Trung / Hàn không có ranh giới từ
 * nên bỏ qua điều kiện này.
 */
export function countIn(text: string, term: string, whole: boolean): number {
  if (term === '') return 0;
  const edge = whole && !HAS_CJK.test(term);
  let n = 0;
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) {
    if (!edge || !(WORD.test(text[at - 1] ?? ' ') || WORD.test(text[at + term.length] ?? ' '))) n++;
  }
  return n;
}
