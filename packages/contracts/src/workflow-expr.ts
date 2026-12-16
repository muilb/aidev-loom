// Template `{{ đường.dẫn }}` (02 §3.5) và điều kiện `when` (02 §3.6) của workflow DSL — hàm thuần, không phụ thuộc schema.
// Runner (lõi) và `workflow.preview` (service-workflow-catalog) dùng cùng các hàm này (plan F02 §3, T-02-07).

/** Một đường dẫn: các đoạn `[A-Za-z0-9_-]` nối bằng dấu chấm, bắt đầu bằng chữ cái hoặc `_`. */
const PATH = /^[a-zA-Z_][\w-]*(?:\.[\w-]+)*$/;
// Một đoạn `[^{}]*` rồi trim — không để nhiều nhóm cùng ăn dấu cách (tránh quay lui bậc hai với `{{` + nhiều dấu cách).
const TAG = /\{\{([^{}]*)\}\}/g;

/** Mọi đường dẫn trong `{{ … }}` của một chuỗi, theo thứ tự; `bad` là nội dung thẻ không phải đường dẫn (biểu thức, rỗng). */
export function templatePaths(text: string): { paths: string[]; bad: string[] } {
  const paths: string[] = [];
  const bad: string[] = [];
  for (const m of text.matchAll(TAG)) {
    const inner = (m[1] ?? '').trim();
    (PATH.test(inner) ? paths : bad).push(inner);
  }
  return { paths, bad };
}

/** Mọi chuỗi trong một giá trị (sâu), kèm đường dẫn khoá — để kiểm template tĩnh trong `with`. */
export function deepStrings(v: unknown, at: (string | number)[] = []): { at: (string | number)[]; text: string }[] {
  if (typeof v === 'string') return [{ at, text: v }];
  if (Array.isArray(v)) return v.flatMap((x, i) => deepStrings(x, [...at, i]));
  if (v !== null && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => deepStrings(x, [...at, k]));
  return [];
}

export type WhenLiteral = string | number | boolean | null;
export type WhenExpr =
  | { op: 'truthy'; path: string }
  | { op: 'not'; path: string }
  | { op: '==' | '!='; path: string; value: WhenLiteral };

function literal(raw: string): WhenLiteral | undefined {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  const q = /^"([^"\\]*)"$|^'([^'\\]*)'$/.exec(raw);
  if (q) return q[1] ?? q[2] ?? '';
  return /^[\w.-]+$/.test(raw) ? raw : undefined; // chữ trần = chuỗi (`label == docs`, F14 §5)
}

/**
 * Ngữ pháp 02 §3.6: `<đường.dẫn>` | `not <đường.dẫn>` | `<đường.dẫn> == <literal>` | `<đường.dẫn> != <literal>`.
 * Không có `and` / `or`. Literal: số, `true` / `false` / `null`, chuỗi trong nháy, hoặc chữ trần (coi là chuỗi).
 */
export function parseWhen(text: string): WhenExpr | null {
  const s = text.trim();
  const cmp = /^([^\s=!]+)\s*(==|!=)\s*(.+)$/.exec(s);
  if (cmp) {
    const [, path = '', op, raw = ''] = cmp;
    const value = literal(raw.trim());
    return PATH.test(path) && value !== undefined ? { op: op as '==' | '!=', path, value } : null;
  }
  const not = /^not\s+(\S+)$/.exec(s);
  if (not) return PATH.test(not[1] ?? '') ? { op: 'not', path: not[1] ?? '' } : null;
  return PATH.test(s) && s !== 'not' ? { op: 'truthy', path: s } : null;
}

/** Tra cứu đường dẫn; không có → `undefined` (bước bị bỏ qua thì không có output). */
export function lookupPath(root: Record<string, unknown>, path: string): unknown {
  let cur: unknown = root;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, key)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Sai: `undefined`, `null`, `false`, `0`, `''`, mảng rỗng. Còn lại đúng. */
export function isTruthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined && v !== null && v !== false && v !== 0 && v !== '';
}

/** Tính `when` trên gốc template (02 §3.5). So sánh chặt theo kiểu (`3` khác `"3"`). */
export function evalWhen(expr: WhenExpr, root: Record<string, unknown>): boolean {
  const v = lookupPath(root, expr.path);
  switch (expr.op) {
    case 'truthy':
      return isTruthy(v);
    case 'not':
      return !isTruthy(v);
    case '==':
      return (v ?? null) === expr.value;
    case '!=':
      return (v ?? null) !== expr.value;
  }
}
