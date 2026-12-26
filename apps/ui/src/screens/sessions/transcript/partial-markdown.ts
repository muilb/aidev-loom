// Markdown dở dang của chữ dở (F03 R4c): đóng tạm khối code và bảng đang viết để `SafeMarkdown` vẽ ngay đúng dạng, không
// hiện cú pháp thô rồi nhảy hình khi phần sau tới. Thuần; chỉ thêm / thay ở cuối, không đổi phần đã viết.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** Hàng phân cách của bảng GFM (có thể còn dở): chỉ `|`, `-`, `:` và khoảng trắng. */
const DELIMITER_CHARS = /^[\s|:-]*$/;
const DELIMITER_CELL = /^:?-+:?$/;

/** Rào của khối code còn mở ở cuối (`null` = không còn khối mở). Rào đóng: cùng ký tự, dài ít nhất bằng, sau đó trống. */
function openFence(lines: readonly string[]): string | null {
  let open: string | null = null;
  for (const line of lines) {
    const m = FENCE.exec(line)?.[1];
    if (m === undefined) continue;
    if (open === null) open = m;
    else if (m[0] === open[0] && m.length >= open.length && line.trim() === m) open = null;
  }
  return open;
}

/** Ô của một hàng bảng (bỏ `|` hai đầu; `\|` không tách ô). */
function cells(line: string): string[] {
  const body = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return body.split(/(?<!\\)\|/);
}

function isDelimiterRow(line: string, count: number): boolean {
  const c = cells(line).map((x) => x.trim());
  return c.length === count && c.every((x) => DELIMITER_CELL.test(x));
}

/** Hàng đầu của bảng đang viết: bắt đầu bằng `|` và còn ít nhất một `|` nữa. */
function looksLikeHeader(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && t.indexOf('|', 1) > 0;
}

/** Bảng ở cuối mới có hàng đầu (hàng phân cách chưa có hoặc còn dở) → thêm hàng phân cách tạm. */
function closeTable(lines: string[]): string[] | null {
  const last = lines.length - 1;
  const header = DELIMITER_CHARS.test(lines[last] ?? '') && last > 0 && looksLikeHeader(lines[last - 1] ?? '') ? last - 1 : last;
  const head = lines[header] ?? '';
  if (!looksLikeHeader(head) || (header > 0 && looksLikeHeader(lines[header - 1] ?? ''))) return null;
  const count = cells(head).length;
  if (header < last && isDelimiterRow(lines[last] ?? '', count)) return null;
  return [...lines.slice(0, header + 1), `|${' --- |'.repeat(count)}`];
}

export function closeOpenMarkdown(text: string): string {
  const lines = text.split('\n');
  const fence = openFence(lines);
  if (fence !== null) return `${text}${text.endsWith('\n') ? '' : '\n'}${fence}`;
  const table = closeTable(lines);
  return table === null ? text : table.join('\n');
}
