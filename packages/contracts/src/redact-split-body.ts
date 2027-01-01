// Gom các mảnh sau tiền tố của một khoá cho `redact-split.ts`: mảnh nào thuộc khoá, khi nào thì khoá đã hết, và cả phần gom được có phải khoá không.
import { type Kind, looksReal, readsAsText } from './redact-split-kinds.ts';

/** Mảnh ngắn hơn chừng này không nói lên gì. */
const SHORT = 3;
/** Loại không biết trước độ dài: gặp chừng này chữ thường liền nhau thì khoá đã hết. */
const WORDS_MAX = 16;
/** Chữ thuần, không số: đứng sau một khoá đã đủ dài thì là chữ của câu, dù dài bằng các cụm trước. */
const PLAIN = /^[A-Z]?[a-z]+$/;
/**
 * Khoá viết thành từng cụm dài bằng nhau: cụm ngắn dễ đọc như chữ thường nên không dựa vào đó để dừng. Cụm đầu có thể ngắn hơn, vì dòng có thể bắt
 * đầu bằng chữ khác. Trả hàm nhận độ dài từng cụm rồi trả số cụm tính tới lúc đó; 0 = không đều nhau.
 */
function evenClusters(): (length: number) => number {
  let [count, head, size, even] = [0, 0, 0, true];
  return (length) => {
    count += 1;
    if (count === 1) head = length;
    else if (count === 2) [size, even] = [length, head <= length];
    else even &&= length === size;
    return even ? count : 0;
  };
}

/** `lead`: các mảnh của tiền tố. */
export function collectKey(k: Kind, lead: readonly string[]) {
  const even = evenClusters();
  const longest = Math.max(...(k.usual ?? [k.full]));
  let body = '';
  let split = lead.length > 1; // đã qua chỗ ngắt nào chưa
  let words = 0; // số ký tự của các mảnh trông như chữ thường
  let idle = 0; // … tính từ mảnh ngẫu nhiên gần nhất
  let complete = false; // đã có lúc dài đúng một cỡ hay gặp: từ đó chữ thường là chữ của câu

  /** Số đem so với `full` hay `usual`: cả phần sau tiền tố, hoặc riêng phần cuối khi khoá có nhiều phần. */
  function size(): number {
    if (k.parts === undefined) return body.length;
    const parts = body.split('.');
    return parts.length === k.parts ? (parts.at(-1)?.length ?? 0) : 0;
  }
  return {
    /** Còn thiếu bao nhiêu ký tự nữa thì đủ dài. */
    left: (): number => k.full - body.length,
    /** Vừa qua dấu chấm ngăn hai phần. */
    atDot: (): boolean => body.endsWith('.'),
    /** `real`: từ đầu tới hết mảnh này là một khoá bị ngắt. `done`: không đọc tiếp nữa. */
    add(part: string, gap: boolean): { real: boolean; done: boolean } {
      const first = body === '';
      if (first) lead.forEach((piece, i) => (i < lead.length - 1 || gap) && even(piece.length));
      const clusters = even(part.length + (first && !gap ? (lead.at(-1)?.length ?? 0) : 0));
      const inRow = clusters > 2;
      const word = part.length >= SHORT && readsAsText(k, part, complete);
      split ||= gap;
      body += part;
      if (word) words += part.length;
      idle = word && !inRow ? idle + part.length : 0;
      const before = complete;
      const fits = !complete && (k.exact ? size() === k.full : k.usual?.includes(size()) === true);
      complete ||= fits;
      const keep = first || fits || (part.length >= SHORT && !word) || (inRow && !(before && PLAIN.test(part)));
      const long = body.length >= k.full || (fits && size() >= longest) || (k.parts !== undefined && body.split('.').length > k.parts);
      // Mới hai cụm bằng nhau thì chưa biết có phải dãy cụm đều không.
      return { real: keep && split && looksReal(k, body, words, fits || inRow), done: long || (!k.exact && idle >= WORDS_MAX && clusters !== 2) };
    },
  };
}
