// Đo lần agent tự đọc kho memory (F15 R30, R31; T-15-12): tool `Read` / `Grep` của lượt trúng `.aidev/memory/**/<id>.md` trong
// worktree → `memory_usage` `kind: read` kèm byte và token **ước lượng**. Event của provider chỉ mang ~300 ký tự đầu của kết quả:
// - `Read`: đếm trên file trong worktree, đúng khoảng dòng đã hỏi;
// - `Grep`: đếm trên đoạn kết quả thấy được, nên kết quả dài cho số thấp hơn thật và có thể sót mục nằm sau đoạn đó.
// File sai định dạng không phải unit (R18) nên không ghi. Đọc bằng lệnh shell (`cat`, mọi lần đọc của Codex) không đếm được.
import { randomUUID } from 'node:crypto';
import type { ExecutedToolCall } from '@aidev/kernel';
import { estimateMemoryTokens } from '@aidev/service-memory-retrieval';
import { parseEntry } from './entry.ts';
import type { MemoryDb } from './episodes.ts';

/** File của kho memory mà `file` (tuyệt đối, hay tương đối với `cwd`) trỏ tới trong worktree `cwd`; không phải mục của kho → null. */
export type WorktreeMemoryFile = (cwd: string, file: string) => { path: string; text: string } | null;

export interface ReadMeterDeps {
  db: MemoryDb;
  file: WorktreeMemoryFile;
  now?: () => number;
  newId?: () => string;
}

const INSERT_SQL = `INSERT INTO memory_usage (id, step_run_id, scope, tier, unit_id, kind, signals_json, tokens_est, bytes_read, created_at)
  VALUES (?, ?, 'team', ?, ?, 'read', '[]', ?, ?, ?)`;
/** Số dòng `Read` của Claude Code trả khi không có `limit`. */
const READ_LINES = 2000;
/** `Read` không trả lại nội dung vì phiên đã có (câu của Claude Code 2.x): agent không đọc thêm token nào. */
const ALREADY_READ = /^(?:File unchanged since|Wasted call|<system-reminder>This file is already)/;
const NO_MATCH = /(?:^|\s)No (?:matches|files) found|No entries at this offset/;
/** Đường dẫn mục memory trong kết quả `Grep`; `\` trên Windows. */
const HIT = /(?:[A-Za-z]:)?[^\s:]*\.aidev[\\/]memory[\\/][^\s:]+\.md(?!\w)/g;
/** Dòng kết quả `file:số:chữ`. `summary` đã gộp xuống dòng thành dấu cách nên phải tách lại theo dạng này. */
const LINE = /^((?:[A-Za-z]:)?[^\s:]+):\d+:/;
const NEXT_LINE = /\s(?=(?:[A-Za-z]:)?[^\s:]+:\d+:)/;

const whole = (v: unknown, min: number): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= min ? v : undefined);

/** Kết quả `Grep` → [đường dẫn, chữ agent thấy] của từng file memory. Chữ của một dòng nhắc tới đường dẫn memory không phải là trúng. */
function grepParts(input: Record<string, unknown>, summary: string): [string, string][] {
  const parts = summary.split(NEXT_LINE).flatMap((line): [string, string][] => {
    const file = LINE.exec(line)?.[1];
    if (file !== undefined) return [[file, line]];
    // Danh sách file (`files_with_matches`, `count`), hoặc dòng không có số.
    const hits = [...line.matchAll(HIT)];
    return hits.map((h, i) => [h[0], line.slice(h.index, hits[i + 1]?.index).trim()]);
  });
  if (parts.length > 0) return parts;
  // Tìm trong đúng một file: kết quả có thể không nhắc tên file.
  return typeof input['path'] === 'string' && !NO_MATCH.test(summary) ? [[input['path'], summary]] : [];
}

/** Xuống dòng tính là `\n`: git trên Windows đổi thành `\r\n` lúc checkout, nên cùng một mục phải ra cùng số byte trên mọi máy. */
function readPart(input: Record<string, unknown>, text: string): string {
  const from = (whole(input['offset'], 1) ?? 1) - 1;
  return text.split(/\r?\n/).slice(from, from + (whole(input['limit'], 1) ?? READ_LINES)).join('\n');
}

/** Nhận từng tool call đã chạy xong (`KernelRuntime.onToolDone`); mỗi mục một dòng cho mỗi lần gọi tool. */
export function createReadMeter({ db, file, now = Date.now, newId = randomUUID }: ReadMeterDeps): (stepRunId: string, call: ExecutedToolCall) => void {
  const insert = db.prepare(INSERT_SQL);
  return (stepRunId, { tool, input, cwd, summary }) => {
    if ((tool !== 'Read' && tool !== 'Grep') || typeof input !== 'object' || input === null) return;
    const args = input as Record<string, unknown>;
    const target = args['file_path'];
    if (tool === 'Read' && (typeof target !== 'string' || ALREADY_READ.test(summary))) return;
    const parts: [string, string | null][] = tool === 'Read' ? [[target as string, null]] : grepParts(args, summary);
    const read = new Map<string, { tier: string; text: string }>();
    for (const [name, part] of parts) {
      const f = file(cwd, name);
      const r = f ? parseEntry(f.path, f.text) : null;
      if (!f || !r || !('entry' in r)) continue;
      const { id, type } = r.entry.frontmatter;
      const text = part ?? readPart(args, f.text);
      if (text !== '') read.set(id, { tier: type === 'howto' ? 'procedural' : 'semantic', text: `${read.get(id)?.text ?? ''}${text}` });
    }
    for (const [id, { tier, text }] of read) insert.run(newId(), stepRunId, tier, id, estimateMemoryTokens(text), Buffer.byteLength(text), now());
  };
}
