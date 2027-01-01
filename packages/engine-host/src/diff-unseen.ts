// File nào chưa đưa trọn phần đổi vào diff của prompt (F07 R1, F10 R20): để màn kết quả nói AI có thể chưa xem hết chỗ nào.
import type { RawDiffEntry } from '@aidev/adapter-git';
import { REVIEW_LIMITS, type ReviewUnseen } from '@aidev/contracts';

/** Dòng nội dung của patch luôn có tiền tố nên không bắt đầu bằng `diff --git`. */
const BLOCK = /(?<![^\n])(?=diff --git )/;

/** Các khối của `text` (danh sách file rồi patch) nằm trọn trong `kept` ký tự đầu, theo dòng đầu của khối. */
function wholeBlocks(text: string, kept: number): { whole: string[]; cut: string[] } {
  const whole: string[] = [];
  const cut: string[] = [];
  let at = 0;
  for (const block of text.split(BLOCK)) {
    at += block.trimEnd().length;
    if (block.startsWith('diff --git ')) (at <= kept ? whole : cut).push(block.split('\n', 1)[0] ?? '');
    at += block.length - block.trimEnd().length;
  }
  return { whole, cut };
}

/**
 * `wanted`: file đáng lẽ có nội dung (bỏ file nhạy cảm và nhị phân); `shown`: file đã hỏi git; `text`: diff trước khi cắt ở `kept` ký tự.
 * File không tìm thấy khối của nó trong phần giữ lại thì tính là chưa đưa trọn.
 */
export function unseenFiles(o: { total: number; wanted: readonly RawDiffEntry[]; shown: ReadonlySet<string>; text: string; kept: number }): ReviewUnseen | undefined {
  const { whole, cut } = wholeBlocks(o.text, o.kept);
  const has = (heads: readonly string[], path: string) => heads.some((h) => h.endsWith(` b/${path}`));
  const all = o.kept >= o.text.length;
  const files = o.wanted.filter(({ path }) => !o.shown.has(path) || (!all && (has(cut, path) || !has(whole, path)))).map((e) => e.path);
  return files.length === 0 ? undefined : { count: files.length, total: o.total, files: files.slice(0, REVIEW_LIMITS.unseenFiles) };
}
