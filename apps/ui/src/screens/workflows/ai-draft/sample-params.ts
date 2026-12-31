// Tham số cho lần chạy thử của bản nháp do AI viết (F05 R12, AC-05-35; T-05-46). Điền thế nào là việc của `dryRunParams`; ở đây chỉ thêm
// chỗ nào lấy từ đâu để hiện cho người dùng. Hàm thuần.
import { dryRunParams, validateSessionInput, type ParamDecl, type Params, type ParamValue, type SessionFieldError } from '@aidev/contracts';

type Decls = Readonly<Record<string, ParamDecl>>;

const isBlank = (v: ParamValue | undefined) => v === undefined || (Array.isArray(v) ? v.length === 0 : typeof v === 'string' && v.trim() === '');

/** Mặc định để trống thì engine coi như không có. */
const withoutBlanks = (decls: Decls): Record<string, ParamDecl> =>
  Object.fromEntries(Object.entries(decls).map(([name, d]) => [name, isBlank(d.default) ? { ...d, default: undefined } : d]));

/** Các tham số phải hỏi người dùng. */
export function askedParams(decls: Decls): Record<string, ParamDecl> {
  const { ask } = dryRunParams(withoutBlanks(decls));
  return Object.fromEntries(Object.entries(decls).filter(([name]) => ask.includes(name)));
}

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
  const { params } = dryRunParams(withoutBlanks(decls), typed);
  const used = Object.entries(decls).map(([name, d]): UsedParam => {
    const base = { name, label: d.label ?? name };
    const value = params[name];
    if (value !== undefined) return { ...base, value, from: Object.hasOwn(typed, name) ? 'typed' : 'sample' };
    return d.default === undefined || isBlank(d.default) ? { ...base, value: null, from: 'empty' } : { ...base, value: d.default, from: 'default' };
  });
  return { params, used };
}

/** Lỗi của các ô đang nhập, cùng hàm với engine; khoá = tên tham số. */
export function typedErrors(asked: Record<string, ParamDecl>, typed: Readonly<Record<string, string>>): Partial<Record<string, SessionFieldError>> {
  const r = validateSessionInput({ params: asked, input: { request: 'none' } }, { params: typed });
  return r.ok ? {} : Object.fromEntries(Object.entries(r.fieldErrors).map(([k, code]) => [k.slice('params.'.length), code]));
}
