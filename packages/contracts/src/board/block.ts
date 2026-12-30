// Tìm khối mã Markdown theo tên trong câu trả lời của agent (F17 R43, R49). Dùng chung cho khối thẻ nháp và khối gợi ý sprint.
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;

export interface FencedBlock { body: string; closed: boolean }

/** Khối nằm trong một khối mã khác (agent đưa ví dụ) không được tính, nên phải theo dõi mọi khối mã, không chỉ tìm tên. */
export function fencedBlocks(text: string, name: string): FencedBlock[] {
  const found: FencedBlock[] = [];
  let open: { fence: string; lines: string[] | null } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = FENCE.exec(line);
    if (open === null) {
      if (m) open = { fence: m[1] ?? '', lines: m[2] === name ? [] : null };
    } else if (m && m[2] === '' && m[1]?.startsWith(open.fence)) {
      if (open.lines) found.push({ body: open.lines.join('\n'), closed: true });
      open = null;
    } else open.lines?.push(line);
  }
  if (open?.lines) found.push({ body: open.lines.join('\n'), closed: false });
  return found;
}

export function parseJson(body: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(body) as unknown };
  } catch {
    return null;
  }
}
