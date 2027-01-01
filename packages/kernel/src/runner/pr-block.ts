// Khối của app trong mô tả PR (F10 R8b; T-10-43): "Xung đột với base" và "Nguồn gốc (aidev)" nằm giữa hai dòng đánh dấu. Chỉ thay khối
// khi chữ trong đó đúng là bản app viết lần trước; chữ ngoài khối không đổi một byte nào. Hàm thuần, trừ `lastBlockHash` đọc DB.
import { createHash } from 'node:crypto';
import { GitPrOutputSchema, type Db } from '@aidev/contracts';

const BEGIN = '<!-- aidev:begin -->';
const END = '<!-- aidev:end -->';
/** Dòng đánh dấu phải đứng riêng một dòng; mỗi mở khối ghép với đóng khối gần nhất sau nó, không vắt qua một mở khối khác. */
const BLOCKS = new RegExp(`(?<=^|\\n)${BEGIN}\\r?\\n(?:(?!${BEGIN}\\r?\\n)[^\\n]*\\n)*?${END}(?=\\r?\\n|$)`, 'g');

export interface PrBlock {
  text: string;
  hash: string;
}

/** Kiểu xuống dòng khác nhau vẫn là cùng một khối: GitHub đổi sang `\r\n` khi người dùng sửa trên web. */
const hashOf = (block: string): string => createHash('sha256').update(block.replaceAll('\r\n', '\n'), 'utf8').digest('hex');

export function prBlock(content: string): PrBlock {
  const text = `${BEGIN}\n${content.trimEnd()}\n${END}`;
  return { text, hash: hashOf(text) };
}

/**
 * Mô tả PR sau khi cập nhật. `lastHash` = khối app viết lần trước vào PR này. Khối mới đã có sẵn (chạy lại bước sau khi đã ghi) → giữ
 * nguyên; không còn khối nào nguyên như app viết → thêm khối mới vào cuối.
 */
export function withBlock(body: string, next: PrBlock, lastHash: string | null): string {
  const found = [...body.matchAll(BLOCKS)].map((m) => ({ at: m.index, text: m[0], hash: hashOf(m[0]) }));
  if (found.some((b) => b.hash === next.hash)) return body;
  const last = lastHash === null ? undefined : found.findLast((b) => b.hash === lastHash);
  if (last) return body.slice(0, last.at) + next.text + body.slice(last.at + last.text.length);
  return body === '' ? next.text : `${body}\n\n${next.text}`;
}

/** Điều kiện trên `events` phải giữ đúng chữ của chỉ mục `events_pr_url` (migration 019), khác đi thì SQLite đọc lại mọi event PR. */
export const LAST_BLOCK_SQL = `SELECT output_json AS o FROM step_runs
  WHERE session_id IN (SELECT session_id FROM events
    WHERE type IN ('pr_created', 'pr_updated') AND json_valid(payload_json) AND json_extract(payload_json, '$.url') = ?)
    AND json_extract(output_json, '$.url') = ? AND json_extract(output_json, '$.bodyBlockHash') IS NOT NULL
  ORDER BY rowid DESC LIMIT 1`;

/** Mã băm của khối app viết gần nhất vào PR `url`, ở bất kỳ phiên nào; chưa viết bao giờ → `null`. */
export function lastBlockHash(db: Db, url: string): string | null {
  const rows = db.prepare(LAST_BLOCK_SQL).all<{ o: string }>(url, url);
  const out = GitPrOutputSchema.safeParse(JSON.parse(rows[0]?.o ?? 'null'));
  return out.success ? (out.data.bodyBlockHash ?? null) : null;
}
