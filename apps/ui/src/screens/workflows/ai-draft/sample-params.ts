// Tham số cho lần chạy thử của bản nháp do AI viết (F05 R12, AC-05-35; T-05-46). App tự điền tham số bắt buộc; riêng chữ phải theo `pattern`
// mà không có mặc định thì không đoán, để người dùng nhập. Hàm thuần.
import { validateSessionInput, type ParamDecl, type Params, type ParamValue, type SessionFieldError } from '@aidev/contracts';

type Decls = Readonly<Record<string, ParamDecl>>;

/** Giá trị mẫu của chữ tự do; người dùng thấy nó ở kết quả. */
const SAMPLE_TEXT = 'mau';

const isBlank = (v: ParamValue | undefined) => v === undefined || (Array.isArray(v) ? v.length === 0 : typeof v === 'string' && v.trim() === '');

function sampleOf(decl: ParamDecl): ParamValue | null {
  switch (decl.type) {
    case 'boolean':
      return false;
    case 'integer':
      return 1;
    case 'enum':
      return decl.values[0] ?? null;
    case 'list':
      return [SAMPLE_TEXT];
    case 'string':
      return decl.pattern === undefined ? SAMPLE_TEXT : null;
  }
}

/** Các tham số phải hỏi người dùng. */
export const askedParams = (decls: Decls): Record<string, ParamDecl> =>
  Object.fromEntries(Object.entries(decls).filter(([, d]) => d.required === true && isBlank(d.default) && sampleOf(d) === null));

export interface UsedParam {
  name: string;
  label: string;
  /** null = để trống. */
  value: ParamValue | null;
  from: 'default' | 'sample' | 'typed' | 'empty';
}

export interface FilledParams {
  /** Gửi cho `workflow.dryRun`; giá trị mặc định thì engine tự lấy. */
  params: Params;
  used: UsedParam[];
}

/** `typed`: giá trị người dùng nhập cho các tham số của `askedParams`. */
export function fillParams(decls: Decls, typed: Readonly<Record<string, string>>): FilledParams {
  const used = Object.entries(decls).map(([name, d]): UsedParam => {
    const base = { name, label: d.label ?? name };
    if (!isBlank(d.default)) return { ...base, value: d.default ?? null, from: 'default' };
    if (d.required !== true) return { ...base, value: null, from: 'empty' };
    const sample = sampleOf(d);
    if (sample !== null) return { ...base, value: sample, from: 'sample' };
    const own = typed[name];
    return own === undefined ? { ...base, value: null, from: 'empty' } : { ...base, value: own, from: 'typed' };
  });
  return { params: Object.fromEntries(used.flatMap((u) => (u.value !== null && (u.from === 'sample' || u.from === 'typed') ? [[u.name, u.value]] : []))), used };
}

/** Lỗi của các ô đang nhập, cùng hàm với engine; khoá = tên tham số. */
export function typedErrors(asked: Record<string, ParamDecl>, typed: Readonly<Record<string, string>>): Partial<Record<string, SessionFieldError>> {
  const r = validateSessionInput({ params: asked, input: { request: 'none' } }, { params: typed });
  return r.ok ? {} : Object.fromEntries(Object.entries(r.fieldErrors).map(([k, code]) => [k.slice('params.'.length), code]));
}
