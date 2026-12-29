// Phần tính của eval memory offline (F15 R13, R50, R51 phần truy xuất; T-15-15): đọc dataset jsonl, mã băm dataset, gộp chỉ số.
// Hàm thuần, không I/O: `memory-eval.ts` đọc file và gọi `memory.tryRetrieve`. Gói memory chỉ được gọi qua API công khai
// (Owner chốt 2026-12-24: phần chạy eval nằm ngoài `service-memory`).
import { createHash } from 'node:crypto';
import { type MemoryEvalMetrics, type MemoryEvalRow, MemoryEvalRowSchema, type MemoryLevel, type MemoryStrategyId } from '@aidev/contracts';
import { fail, publicId, safeLine } from '@aidev/service-memory-retrieval';

/** Trần của dataset: mỗi dòng là một lần truy xuất cho mỗi mức, nên giữ nhỏ để lệnh chạy trong vài giây. */
export const EVAL_LIMITS = { maxFiles: 50, maxBytes: 4 * 1024 * 1024, maxRows: 1000 } as const;

export interface DatasetFile {
  /** Đường dẫn từ gốc repo, dấu `/`. */
  path: string;
  text: string;
}

export interface Dataset {
  rows: MemoryEvalRow[];
  /** sha256 hex của các file theo thứ tự đường dẫn: cùng nội dung → cùng mã, để so các lần chạy. */
  hash: string;
}

const invalid = (file: string, line: number, why: string) =>
  fail('invalid_input', 'dataset_invalid', `${safeLine(file, 300)} dòng ${line}: ${safeLine(why, 300)}`);

function parseLine(file: string, line: number, text: string): MemoryEvalRow {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw invalid(file, line, 'không phải JSON');
  }
  const row = MemoryEvalRowSchema.safeParse(raw);
  if (!row.success) throw invalid(file, line, row.error.issues.map((i) => `${i.path.join('.') || '(dòng)'}: ${i.message}`).join('; '));
  return row.data;
}

/** Dòng trống bỏ qua; dòng sai → `invalid_input` / `dataset_invalid` kèm file và số dòng, không chạy nửa dataset. */
export function parseDataset(files: readonly DatasetFile[]): Dataset {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hash = createHash('sha256');
  const rows: MemoryEvalRow[] = [];
  for (const f of sorted) {
    hash.update(`${f.path}\0${f.text}\0`);
    const lines = f.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i]?.trim() ?? '';
      if (text === '') continue;
      if (rows.length >= EVAL_LIMITS.maxRows) throw fail('invalid_input', 'dataset_too_large', `Dataset quá ${EVAL_LIMITS.maxRows} dòng`);
      rows.push(parseLine(f.path, i + 1, text));
    }
  }
  if (rows.length === 0) throw fail('not_found', 'dataset_empty', 'Dataset không có dòng nào');
  return { rows, hash: hash.digest('hex') };
}

/** Kết quả truy xuất của một dòng ở một chiến lược: mục đã chèn vào khối (không tính mục bị cắt vì hết trần). */
export interface RowResult {
  strategy: MemoryStrategyId;
  level: MemoryLevel;
  selected: readonly string[];
  tokensEst: number;
}

interface Tally { rows: number; hit: number; expected: number; selected: number; staleHit: number; stale: number; tokens: number }

/** `id` trong kết quả truy xuất đã qua `publicId`: so nhãn theo cùng cách. */
const ids = (xs: readonly string[] | undefined): Set<string> => new Set((xs ?? []).map(publicId));
const count = (xs: Iterable<string>, of: Set<string>): number => [...xs].filter((x) => of.has(x)).length;
const ratio = (n: number, of: number, empty: number): number => (of === 0 ? empty : n / of);
const round = (v: number): number => Math.round(v * 10_000) / 10_000;

/**
 * Gộp theo tổng (micro) trên mọi dòng, cho từng cặp chiến lược × mức (R51):
 * recall = Σ |chọn ∩ expected| / Σ |expected| (không có `expected` nào → 1, không bỏ sót gì);
 * precision = Σ |chọn ∩ expected| / Σ |chọn| (không chọn mục nào → 0);
 * staleRate = Σ |chọn ∩ stale| / Σ |stale| (không có `stale` nào → 0); tokensEst = trung bình token ước lượng của khối mỗi dòng.
 * `results[i]` là kết quả của `rows[i]`.
 */
export function evalMetrics(rows: readonly MemoryEvalRow[], results: readonly (readonly RowResult[])[]): MemoryEvalMetrics[] {
  const tallies = new Map<string, Tally & { strategy: MemoryStrategyId; level: MemoryLevel }>();
  rows.forEach((row, i) => {
    const [expected, stale] = [ids(row.expected), ids(row.stale)];
    for (const r of results[i] ?? []) {
      const key = `${r.strategy}\0${r.level}`;
      const t = tallies.get(key) ?? { strategy: r.strategy, level: r.level, rows: 0, hit: 0, expected: 0, selected: 0, staleHit: 0, stale: 0, tokens: 0 };
      const chosen = new Set(r.selected);
      t.rows += 1;
      t.hit += count(chosen, expected);
      t.expected += expected.size;
      t.selected += chosen.size;
      t.staleHit += count(chosen, stale);
      t.stale += stale.size;
      t.tokens += r.tokensEst;
      tallies.set(key, t);
    }
  });
  return [...tallies.values()].map((t) => ({
    strategy: t.strategy, level: t.level, rows: t.rows,
    recall: round(ratio(t.hit, t.expected, 1)), precision: round(ratio(t.hit, t.selected, 0)), staleRate: round(ratio(t.staleHit, t.stale, 0)),
    tokensEst: round(ratio(t.tokens, t.rows, 0)),
  }));
}
