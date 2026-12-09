// `validateSessionInput` (F02 §6): hàm thuần dùng chung UI (form), engine (`session.create`) và `aidev-cli run`
// (AC-02-08) — cùng đầu vào cho cùng kết quả. Nhận giá trị thô (chuỗi từ form / `--param key=value`) hoặc đã có kiểu.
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

/**
 * Tiêu đề mặc định (F02 R9, F04 R8): dòng đầu không trống của yêu cầu, cắt 60 ký tự (theo code point);
 * không có yêu cầu → tiêu đề workflow.
 */
export function defaultSessionTitle(workflowTitle: string, request: string | null | undefined): string {
  const line = (request ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '');
  const base = line ?? workflowTitle.trim();
  return Array.from(base).slice(0, DEFAULT_TITLE_CHARS).join('').trim();
}
