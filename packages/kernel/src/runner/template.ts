// Template `{{ đường.dẫn }}` (02 §3.5): chỉ tra cứu, không biểu thức. Phase 1: `params.*`, `session.*`, `project.name`,
// `app.locale` (chưa có `steps.*`, `item`). Không tồn tại → `TemplateError` (step `failed: template_error`).

export class TemplateError extends Error {
  readonly path: string;
  constructor(path: string) {
    super(`template: không có "${path}"`);
    this.name = 'TemplateError';
    this.path = path;
  }
}

const TAG = /\{\{\s*([a-zA-Z_][\w.-]*)\s*\}\}/g;

function lookup(root: Record<string, unknown>, path: string): unknown {
  let cur: unknown = root;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, key)) throw new TemplateError(path);
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Chuỗi giữ nguyên; `null` → rỗng; số / boolean / mảng / object → JSON thụt lề 2 (02 §3.5). */
function show(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  return JSON.stringify(v, null, 2);
}

export function renderTemplate(text: string, root: Record<string, unknown>): string {
  return text.replace(TAG, (_, path: string) => show(lookup(root, path)));
}

/** Render mọi chuỗi trong `with` của bước. */
export function renderDeep<T>(v: T, root: Record<string, unknown>): T {
  if (typeof v === 'string') return renderTemplate(v, root) as T;
  if (Array.isArray(v)) return v.map((x: unknown) => renderDeep(x, root)) as T;
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, renderDeep(x, root)])) as T;
  }
  return v;
}
