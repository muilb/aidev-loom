// Template `{{ đường.dẫn }}` (02 §3.5): chỉ tra cứu, không biểu thức. Gốc: `params.*`, `steps.<id>.output.*`,
// `steps.<id>.status`, `session.*`, `project.name`, `app.locale` (chưa có `item`, Phase 4). Không tồn tại →
// `TemplateError` (step `failed: template_error`). Giá trị do agent viết đưa vào prompt nằm trong khung dữ liệu.
import { escapeFrameText } from '@aidev/contracts';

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

/** Khung dữ liệu cho giá trị do agent viết (02 §3.5): agent đọc như dữ liệu, không phải chỉ dẫn. */
export function frameData(path: string, value: string): string {
  return `<data source="${path}">\n${escapeFrameText(value)}\n</data>`;
}

/**
 * `frame(path)` = giá trị ở `path` do agent viết → đặt trong khung dữ liệu. `afterRequest`: khối đính kèm, đặt một lần ngay sau yêu cầu của
 * người dùng (F18 R15).
 */
export function renderTemplate(text: string, root: Record<string, unknown>, frame?: (path: string) => boolean, afterRequest = ''): string {
  let after = afterRequest === '' ? '' : `\n\n${afterRequest}\n`;
  return text.replace(TAG, (_, path: string) => {
    const v = show(lookup(root, path));
    if (path === 'session.request') {
      const once = after;
      after = '';
      return v + once;
    }
    return frame?.(path) ? frameData(path, v) : v;
  });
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
