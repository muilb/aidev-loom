// `validateSessionInput` (F02 §6): hàm thuần dùng chung UI (form), engine (`session.create`) và `aidev-cli run`
// (AC-02-08) — cùng đầu vào cho cùng kết quả. Nhận giá trị thô (chuỗi từ form / `--param key=value`) hoặc đã có kiểu.
import { redactSecrets } from './redact.ts';
import { MAX_REQUEST_CHARS, requestMode, type ParamDecl, type ParamValue, type Params, type Workflow } from './workflow.ts';

/** Mã lỗi theo trường (khoá i18n). */
export type SessionFieldError = 'required' | 'unknown' | 'type' | 'pattern' | 'enum' | 'too_long' | 'not_allowed';

export interface SessionInputRaw {
  request?: string | null;
  /** Giá trị thô: string | number | boolean | string[]; chuỗi được đổi kiểu theo khai báo. */
  params?: unknown;
}

export type SessionInputResult =
  | { ok: true; value: { request: string | null; params: Params } }
  | {
      ok: false;
      /** Có key tham số không khai báo → `invalid_input` (AC-02-07); còn lại → `validation_failed`. */
      code: 'invalid_input' | 'validation_failed';
      /** Khoá: `request` hoặc `params.<tên>`. */
      fieldErrors: Record<string, SessionFieldError>;
    };

type Coerced = { ok: true; value: ParamValue } | { ok: false; error: SessionFieldError } | { ok: true; value: undefined };

const MISSING: Coerced = { ok: true, value: undefined };

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
}

/** Tách danh sách: dán `A, B, C` hoặc mỗi dòng một giá trị (F02 R4, AC-02-03). */
export function splitList(raw: string): string[] {
  return raw
    .split(/[,\r\n]+/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

function coerceString(decl: Extract<ParamDecl, { type: 'string' }>, v: unknown): Coerced {
  if (typeof v !== 'string') return { ok: false, error: 'type' };
  if (v.length > MAX_REQUEST_CHARS) return { ok: false, error: 'too_long' };
  if (decl.pattern !== undefined) {
    let re: RegExp;
    try {
      re = new RegExp(decl.pattern, 'u');
    } catch {
      return { ok: false, error: 'pattern' };
    }
    if (!re.test(v)) return { ok: false, error: 'pattern' };
  }
  return { ok: true, value: v };
}

function coerceInteger(v: unknown): Coerced {
  const n = typeof v === 'string' && /^[+-]?\d+$/.test(v.trim()) ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) ? { ok: true, value: n } : { ok: false, error: 'type' };
}

function coerceBoolean(v: unknown): Coerced {
  if (typeof v === 'boolean') return { ok: true, value: v };
  if (v === 'true' || v === 'false') return { ok: true, value: v === 'true' };
  return { ok: false, error: 'type' };
}

function coerceList(v: unknown): Coerced {
  const items = typeof v === 'string' ? splitList(v) : v;
  if (!Array.isArray(items) || !items.every((x): x is string => typeof x === 'string')) return { ok: false, error: 'type' };
  const clean = items.map((s) => s.trim()).filter((s) => s !== '');
  return clean.length === 0 ? MISSING : { ok: true, value: clean };
}

function coerce(decl: ParamDecl, v: unknown): Coerced {
  switch (decl.type) {
    case 'string':
      return coerceString(decl, v);
    case 'integer':
      return coerceInteger(v);
    case 'boolean':
      return coerceBoolean(v);
    case 'enum':
      if (typeof v !== 'string') return { ok: false, error: 'type' };
      return decl.values.includes(v) ? { ok: true, value: v } : { ok: false, error: 'enum' };
    case 'list':
      return coerceList(v);
  }
}

function checkRequest(wf: Pick<Workflow, 'input'>, raw: string | null | undefined, errors: Record<string, SessionFieldError>): string | null {
  const mode = requestMode(wf);
  const blank = isBlank(raw);
  if (mode === 'none') {
    if (!blank) errors['request'] = 'not_allowed';
    return null;
  }
  if (blank) {
    if (mode === 'required') errors['request'] = 'required';
    return null;
  }
  const text = raw as string;
  if (text.length > MAX_REQUEST_CHARS) errors['request'] = 'too_long';
  return text;
}

function checkParams(wf: Pick<Workflow, 'params'>, raw: unknown, errors: Record<string, SessionFieldError>): { params: Params; unknownKey: boolean } {
  const decls = wf.params ?? {};
  const params: Params = {};
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    errors['params'] = 'type';
    return { params, unknownKey: true };
  }
  const given = (raw ?? {}) as Record<string, unknown>;
  const unknownKeys = Object.keys(given).filter((k) => !Object.hasOwn(decls, k));
  for (const k of unknownKeys) errors[`params.${k}`] = 'unknown';
  for (const [name, decl] of Object.entries(decls)) {
    const v = Object.hasOwn(given, name) ? given[name] : undefined;
    const r = isBlank(v) ? MISSING : coerce(decl, v);
    if (!r.ok) {
      errors[`params.${name}`] = r.error;
      continue;
    }
    const value = r.value ?? (Array.isArray(decl.default) ? [...decl.default] : decl.default);
    if (value !== undefined) params[name] = value;
    else if (decl.required === true) errors[`params.${name}`] = 'required';
  }
  return { params, unknownKey: unknownKeys.length > 0 };
}

/**
 * Validate yêu cầu + tham số của một session theo khai báo workflow (02 §3.2, §3.4; F02 R2, R4):
 * - `input.request: required` mà trống → `request: required`; `none` mà có yêu cầu → `request: not_allowed` (AC-02-04);
 * - key tham số không khai báo → `invalid_input` (AC-02-07), không bỏ qua im lặng;
 * - thiếu tham số bắt buộc không có mặc định → `required`; sai kiểu / pattern / enum → lỗi tại trường.
 * Giá trị trống (`''`, `[]`, null) được coi như không nhập: dùng `default` nếu có.
 */
export function validateSessionInput(workflow: Pick<Workflow, 'input' | 'params'>, input: SessionInputRaw): SessionInputResult {
  const fieldErrors: Record<string, SessionFieldError> = {};
  const request = checkRequest(workflow, input.request, fieldErrors);
  const { params, unknownKey } = checkParams(workflow, input.params, fieldErrors);
  if (Object.keys(fieldErrors).length > 0) return { ok: false, code: unknownKey ? 'invalid_input' : 'validation_failed', fieldErrors };
  return { ok: true, value: { request, params } };
}

/** Độ dài tiêu đề mặc định (F02 R9, F04 R8). */
export const DEFAULT_TITLE_CHARS = 60;

function paramText(v: ParamValue | undefined): string {
  if (v === undefined) return '';
  if (Array.isArray(v)) return v.map((s) => s.trim()).filter((s) => s !== '').join(', ');
  return String(v).trim();
}

/**
 * Giá trị của tham số chính (F02 R9): tham số `required` đầu tiên theo thứ tự khai báo; không có (hoặc nó trống) →
 * tham số đầu tiên đang có giá trị. `list` nối bằng ", ". Không có giá trị nào → null.
 */
export function mainParamText(decls: Workflow['params'], params: Params): string | null {
  const names = Object.keys(decls ?? {});
  const required = names.find((n) => decls?.[n]?.required === true);
  const fromRequired = required === undefined ? '' : paramText(params[required]);
  if (fromRequired !== '') return fromRequired;
  for (const n of names) {
    const t = paramText(params[n]);
    if (t !== '') return t;
  }
  return null;
}

/** Che khoá trước khi cắt (INV-12): khoá bị cắt ngắn thì bộ lọc không nhận ra nữa. */
function cut(s: string): string {
  return Array.from(redactSecrets(s)).slice(0, DEFAULT_TITLE_CHARS).join('').trim();
}

/**
 * Tiêu đề mặc định (F02 R9, F04 R8), che khoá rồi cắt 60 ký tự (theo code point):
 * - có yêu cầu → dòng đầu không trống của yêu cầu;
 * - không có → `<tiêu đề workflow> — <tham số chính>`; không tham số nào có giá trị → chỉ tiêu đề workflow.
 */
export function defaultSessionTitle(workflow: Pick<Workflow, 'title' | 'params'>, request: string | null | undefined, params: Params = {}): string {
  const line = (request ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '');
  if (line !== undefined) return cut(line);
  const main = mainParamText(workflow.params, params);
  return cut(main === null ? workflow.title.trim() : `${workflow.title.trim()} — ${main}`);
}
