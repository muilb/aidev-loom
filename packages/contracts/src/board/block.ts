// Đọc khối JSON theo tên trong câu trả lời của agent (F17 R43, R49). Dùng chung cho mọi loại khối: ở đây chỉ tìm khối và đọc JSON, khuôn bên trong
// là việc của từng loại.
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;

interface FencedBlock { body: string; closed: boolean }

/** Khối nằm trong một khối mã khác (agent đưa ví dụ) không được tính, nên phải theo dõi mọi khối mã, không chỉ tìm tên. */
function fencedBlocks(text: string, name: string): FencedBlock[] {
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

function parseJson(body: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(body) as unknown };
  } catch {
    return null;
  }
}

/** Khối hỏng trước khi xét tới khuôn. `unclosed`: chưa có dấu đóng, câu trả lời bị dừng giữa chừng. `several`: một câu trả lời có hơn một khối. */
export interface BlockProblem { reason: 'unclosed' | 'several' | 'not_json' }
export type JsonBlockRead = { state: 'none' } | { state: 'broken'; problems: BlockProblem[] } | { state: 'json'; value: unknown };

/** Đọc đúng một khối tên `name` trong cả câu trả lời; từ hai khối trở lên là sai khuôn, không đoán khối nào đúng. */
export function readJsonBlock(reply: string, name: string): JsonBlockRead {
  const broken = (reason: BlockProblem['reason']): JsonBlockRead => ({ state: 'broken', problems: [{ reason }] });
  const [block, ...rest] = fencedBlocks(reply, name);
  if (!block) return { state: 'none' };
  if (rest.length > 0) return broken('several');
  if (!block.closed) return broken('unclosed');
  const json = parseJson(block.body);
  return json ? { state: 'json', value: json.value } : broken('not_json');
}
