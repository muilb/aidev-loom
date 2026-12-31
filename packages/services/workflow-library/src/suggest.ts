// "Có phải bạn muốn …" (AC-05-02): tên gần nhất trong các tên dùng được ở chỗ đó.
import { parseWhen, templatePaths, type Workflow, workflowJsonSchemas } from '@aidev/contracts';
import type { WorkflowProblem } from '@aidev/service-workflow-catalog';
import { knownKeys } from './schema.ts';

/** Số lần thêm, bớt, đổi một ký tự hoặc đảo hai ký tự kề nhau. */
function distance(a: string, b: string): number {
  let [before, prev]: [number[], number[]] = [[], Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? (before[j - 2] ?? 0) + 1 : Infinity;
      row.push(Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1), swap));
    }
    [before, prev] = [prev, row];
  }
  return prev[b.length] ?? 0;
}

/** Tên dài hơn mức này không phải gõ nhầm, và so từng ký tự sẽ chậm. */
const MAX_NAME = 80;

/** Tên gần nhất, sai không quá một phần ba độ dài; không có → undefined. */
export function nearest(name: string, names: readonly string[]): string | undefined {
  if (name.length > MAX_NAME) return undefined;
  const limit = Math.max(1, Math.floor(name.length / 3));
  let best: { name: string; d: number } | undefined;
  for (const n of names) {
    const d = distance(name.toLowerCase(), n.toLowerCase());
    if (n !== name && d <= limit && (best === undefined || d < best.d)) best = { name: n, d };
  }
  return best?.name;
}

const at = (data: unknown, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? (v as Record<string | number, unknown>)[k] : undefined), data);

/** Khoá lạ ở `path`, lấy từ dữ liệu; chỗ không biết danh sách khoá → rỗng. */
export function unknownKeys(data: unknown, path: readonly (string | number)[]): { key: string; suggestion: string | undefined }[] {
  const uses = at(data, [...path.slice(0, 2), 'uses']);
  const known = knownKeys(path, typeof uses === 'string' ? uses : undefined);
  const node = at(data, path);
  if (known === null || node === null || typeof node !== 'object') return [];
  return Object.keys(node).filter((k) => !known.includes(k)).map((key) => ({ key, suggestion: nearest(key, known.filter((k) => !Object.hasOwn(node, k))) }));
}

/** Tham chiếu sai trong một chuỗi có `{{…}}` hoặc một điều kiện `when` → tham chiếu gần nhất. */
function nearestRef(text: string, field: unknown, names: Record<string, readonly string[]>): string | undefined {
  const paths = field === 'when' ? [parseWhen(text)?.path ?? ''] : templatePaths(text).paths;
  for (const p of paths) {
    const [root = '', name = '', ...rest] = p.split('.');
    const known = names[root];
    if (!known || known.includes(name)) continue;
    const n = nearest(name, known);
    return n === undefined ? undefined : [root, n, ...rest].join('.');
  }
  return undefined;
}

export function suggestionFor(p: WorkflowProblem, data: unknown): string | undefined {
  const value = at(data, p.path);
  // Cả file chỉ là một chữ: `data` chưa phải workflow.
  if (typeof value !== 'string' || p.path.length === 0) return undefined;
  if (p.code === 'unknown_step_type') return nearest(value, Object.keys(workflowJsonSchemas().steps));
  // Các mã dưới đây chỉ có khi workflow đã đúng schema.
  const { steps, params } = data as Workflow;
  const before = steps.slice(0, Number(p.path[1])).map((s) => s.id);
  if (p.code === 'goto_not_before' || p.code === 'on_changes_not_before') return nearest(value, before);
  if (p.code === 'step_not_before' || p.code === 'unknown_param') return nearestRef(value, p.path.at(-1), { steps: before, params: Object.keys(params ?? {}) });
  return undefined;
}
