// Danh sách tiêu chí chỉ thử tay được (03 §2): `manual-tests.md` trong thư mục spec, mỗi dòng của bảng một tiêu chí.
// Tiêu chí có dòng đúng thì tính là đã kiểm; dòng thiếu mục, sai dạng hay trỏ biên bản không có → lỗi, không lặng lẽ bỏ qua.
import fs from 'node:fs';
import path from 'node:path';

export const MANUAL_FILE = 'manual-tests.md';
const COLUMNS = ['AC', 'Biên bản', 'Ngày', 'Phiên bản'];

export interface ManualTests {
  ids: Set<string>;
  errors: string[];
}

const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

function realDate(text: string): boolean {
  const at = new Date(`${text}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text);
}

/** Biên bản là link tương đối tới một file có thật trong repo. */
function recordProblem(cell: string, specDir: string, root: string): string | null {
  const target = /^\[[^\]]+\]\(([^)#\s]+)(?:#[^)\s]*)?\)$/.exec(cell)?.[1];
  if (!target || /^[a-z][a-z0-9+.-]*:|^\//i.test(target)) return 'biên bản phải là link tương đối `[tên](đường-dẫn)`';
  const file = path.resolve(specDir, target);
  if (path.relative(root, file).startsWith('..')) return `biên bản ${target} nằm ngoài repo`;
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? null : `không có file biên bản ${target}`;
}

function rowProblems([id = '', record = '', date = '', version = '']: string[], acs: ReadonlySet<string>, specDir: string, root: string): string[] {
  const problems = [
    acs.has(id) ? null : `"${id}" không phải AC có trong spec`,
    recordProblem(record, specDir, root),
    realDate(date) ? null : `ngày thử "${date}" phải dạng YYYY-MM-DD`,
    /\b(?:\d+\.\d+\.\d+|[0-9a-f]{7,40})\b/.test(version) ? null : `phiên bản đã thử "${version}" phải có số bản hoặc mã commit`,
  ];
  return problems.filter((p) => p !== null);
}

/** Không có file = chưa có tiêu chí thử tay nào. */
export function readManualTests(specDir: string, acs: ReadonlySet<string>, root: string): ManualTests {
  const file = path.join(specDir, MANUAL_FILE);
  const out: ManualTests = { ids: new Set(), errors: [] };
  if (!fs.existsSync(file)) return out;
  const table = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((text, i) => ({ text, no: i + 1 })).filter((l) => l.text.trimStart().startsWith('|'));
  const [head, , ...rows] = table;
  if (cells(head?.text ?? '').join('|') !== COLUMNS.join('|')) {
    out.errors.push(`${MANUAL_FILE}: cần đúng một bảng có các cột ${COLUMNS.join(', ')}`);
    return out;
  }
  for (const { text, no } of rows) {
    const row = cells(text);
    const id = row[0] ?? '';
    const problems = rowProblems(row, acs, specDir, root);
    if (row.length !== COLUMNS.length) problems.unshift(`cần ${COLUMNS.length} mục, thấy ${row.length}`);
    if (out.ids.has(id)) problems.push('ghi hai lần');
    if (problems.length) out.errors.push(`${MANUAL_FILE}:${no} ${id}: ${problems.join('; ')}`);
    else out.ids.add(id);
  }
  return out;
}
