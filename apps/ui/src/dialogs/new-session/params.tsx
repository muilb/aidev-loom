// Form tham số của hộp thoại Session mới (F02 R4, T-02-08): tự sinh theo `params` của workflow — string (+ `pattern`),
// integer, boolean (công tắc), enum, list (dán `A, B, C` hoặc mỗi dòng một giá trị, tách bằng `splitList`).
// Form chỉ giữ giá trị thô; đổi kiểu + lỗi do `validateSessionInput` (cùng hàm với engine, AC-02-08).
import { validateSessionInput, type ParamDecl, type Params, type SessionFieldError, type WorkflowSummary } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { useDraftState, type Draft } from './draft.ts';

/** Giá trị thô theo tên tham số: chuỗi như người dùng gõ, boolean cho công tắc. */
export type RawParams = Record<string, string | boolean>;
type Decls = WorkflowSummary['params'];

function initialValue(decl: ParamDecl): string | boolean {
  switch (decl.type) {
    case 'boolean':
      return decl.default ?? false;
    case 'list':
      return (decl.default ?? []).join(', ');
    case 'integer':
      return decl.default === undefined ? '' : String(decl.default);
    default:
      return decl.default ?? '';
  }
}

/** Giá trị ban đầu của form: điền sẵn `default` (R4 "hiện default"); list nối bằng ", ". */
export function initialParams(decls: Decls): RawParams {
  return Object.fromEntries(Object.entries(decls).map(([name, d]) => [name, initialValue(d)]));
}

/** Giá trị đã nhập, chỉ giữ tham số đang khai báo; tham số mới khai báo lấy giá trị ban đầu. */
export function currentParams(decls: Decls, saved: RawParams | undefined): RawParams {
  const init = initialParams(decls);
  if (!saved) return init;
  return Object.fromEntries(Object.keys(decls).map((name) => [name, saved[name] ?? init[name] ?? '']));
}

/** Tham số đã có kiểu (của session cũ, "Chạy lại") → giá trị thô của form; list nối ", " như ô nhập. */
export function rawParams(params: Params): RawParams {
  return Object.fromEntries(Object.entries(params).map(([name, v]) => [name, typeof v === 'boolean' ? v : Array.isArray(v) ? v.join(', ') : String(v)]));
}

/** Giá trị form theo từng workflow: đổi workflow rồi quay lại vẫn giữ những gì đã nhập. */
export function useParamValues(wf: WorkflowSummary | undefined, draft: Draft, prefill: Record<string, RawParams>) {
  const [byWorkflow, setByWorkflow] = useDraftState<Record<string, RawParams>>(draft, 'params', prefill);
  const [touched, setTouched] = useDraftState<ReadonlySet<string>>(draft, 'touched', new Set());
  // Lọc theo khai báo hiện tại: cùng id mà khai báo đổi (đổi project, nạp lại YAML) thì khoá cũ không còn làm
  // `validateSessionInput` báo `unknown` — lỗi mà form không vẽ ra, chỉ khoá nút Bắt đầu.
  const values = wf ? currentParams(wf.params, byWorkflow[wf.id]) : {};
  return {
    values,
    touched: (name: string) => wf !== undefined && touched.has(`${wf.id}:${name}`),
    set(name: string, v: string | boolean) {
      if (!wf) return;
      setByWorkflow((s) => ({ ...s, [wf.id]: { ...currentParams(wf.params, s[wf.id]), [name]: v } }));
      setTouched((s) => new Set(s).add(`${wf.id}:${name}`));
    },
  };
}

/** Tham số đã có kiểu cho Xem trước (F02 R6), không xét ô yêu cầu: còn trống yêu cầu vẫn thấy đúng bước. Tham số sai → `undefined`. */
export function validParams(wf: WorkflowSummary | undefined, values: RawParams): Params | undefined {
  const r = wf && validateSessionInput({ params: wf.params, input: { request: 'none' } }, { params: values });
  return r?.ok ? r.value.params : undefined;
}

/** Khoá i18n cho lỗi của một tham số; `required` / sai kiểu số nguyên có câu riêng (câu `field.*` là của ô yêu cầu). */
export function paramErrorKey(decl: ParamDecl, code: SessionFieldError): string {
  if (code === 'required') return 'param.required';
  if (code === 'type' && decl.type === 'integer') return 'param.integer';
  return `field.${code}`;
}

export interface ParamsFormProps {
  id: string;
  decls: Decls;
  values: RawParams;
  onChange(name: string, v: string | boolean): void;
  /** Lỗi đã lọc theo trường (khoá = tên tham số). */
  errors: Partial<Record<string, SessionFieldError>>;
}

export function ParamsForm({ id, decls, values, onChange, errors }: ParamsFormProps) {
  const { t } = useTranslation('f02');
  const entries = Object.entries(decls);
  if (entries.length === 0) return null;
  return (
    <fieldset className="ns-params">
      <legend>{t('param.legend')}</legend>
      {entries.map(([name, decl], i) => (
        <ParamField key={name} id={`${id}-p${i}`} name={name} decl={decl} value={values[name] ?? initialValue(decl)} onChange={(v) => onChange(name, v)} error={errors[name]} />
      ))}
    </fieldset>
  );
}

interface ParamFieldProps {
  id: string;
  name: string;
  decl: ParamDecl;
  value: string | boolean;
  onChange(v: string | boolean): void;
  error: SessionFieldError | undefined;
}

function ParamField({ id, name, decl, value, onChange, error }: ParamFieldProps) {
  const { t } = useTranslation('f02');
  const hints = [decl.help, decl.type === 'string' && decl.pattern ? t('param.pattern', { pattern: decl.pattern }) : undefined, decl.type === 'list' ? t('param.listHint') : undefined].filter((h) => h !== undefined);
  const describedBy = [hints.length > 0 ? `${id}-hint` : '', error ? `${id}-error` : ''].filter((s) => s !== '').join(' ') || undefined;
  const a11y = { id, 'aria-invalid': error !== undefined, 'aria-required': decl.required === true, 'aria-describedby': describedBy };
  const text = typeof value === 'string' ? value : '';
  const label = (
    <>
      {decl.label ?? name}
      {decl.required === true && <span className="ns-required">{t('field.requiredMark')}</span>}
    </>
  );
  return (
    <div className={`ns-field ns-param ns-param-${decl.type}`}>
      {decl.type === 'boolean' ? (
        <label className="ns-switch">
          <input type="checkbox" role="switch" {...a11y} checked={value === true} aria-checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          <span>{label}</span>
        </label>
      ) : (
        <label htmlFor={id}>{label}</label>
      )}
      {decl.type === 'enum' && (
        <select {...a11y} className="sh-input" value={text} onChange={(e) => onChange(e.target.value)}>
          {decl.default === undefined && <option value="">{t('param.choose')}</option>}
          {decl.values.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      )}
      {decl.type === 'list' && <textarea {...a11y} className="sh-input ns-request" rows={3} value={text} onChange={(e) => onChange(e.target.value)} />}
      {(decl.type === 'string' || decl.type === 'integer') && <input {...a11y} className="sh-input" type="text" inputMode={decl.type === 'integer' ? 'numeric' : undefined} value={text} onChange={(e) => onChange(e.target.value)} />}
      {hints.length > 0 && (
        <p id={`${id}-hint`} className="ns-hint">
          {hints.join(' · ')}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="ns-error" role="alert">
          {t(paramErrorKey(decl, error), { defaultValue: t('field.invalid') })}
        </p>
      )}
    </div>
  );
}

/**
 * Lỗi tham số hiện tại trường: lỗi `validateSessionInput` tại chỗ, lỗi của engine (`params.<tên>`) đè lên. "Bắt buộc"
 * chỉ hiện sau khi người dùng đã sửa trường hoặc bấm Bắt đầu (như ô yêu cầu); lỗi khác (pattern, kiểu…) hiện ngay.
 */
export function visibleParamErrors(local: Record<string, SessionFieldError>, server: Record<string, string>, shown: (name: string) => boolean): Partial<Record<string, SessionFieldError>> {
  const out: Partial<Record<string, SessionFieldError>> = {};
  for (const [k, code] of Object.entries(local)) {
    const name = k.replace(/^params\./, '');
    if (k.startsWith('params.') && (code !== 'required' || shown(name))) out[name] = code;
  }
  for (const [k, code] of Object.entries(server)) if (k.startsWith('params.')) out[k.slice('params.'.length)] = code as SessionFieldError;
  return out;
}
