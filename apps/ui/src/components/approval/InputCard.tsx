// Thẻ "Cần bạn" của bước `input` (F09 R3, T-09-09): form sinh từ `schema` (enum, string, integer, boolean), mọi trường
// bắt buộc, không chọn sẵn giá trị nào. Gửi `input.submit({approvalId, values})`; engine kiểm lại bằng cùng hàm
// `validateInputValues`. `conflict` = đã trả lời ở nơi khác (R9). `submitted` → thẻ chỉ đọc, liệt kê câu trả lời (R8).
import { type InputField, type InputValues } from '@aidev/contracts';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApprovalCardInfo } from './ApprovalCard.tsx';
import { checkForm, ENUM_RADIO_MAX, shownValue, stringMax, type FieldErrors, type RawValues } from './inputForm.ts';
import { waitingMinutes, type InputPayload } from './model.ts';
import { useSubmitInput } from './useSubmitInput.ts';
import './approval.css';

export interface InputCardProps {
  approval: ApprovalCardInfo;
  payload: InputPayload;
  /** Câu trả lời đã gửi (R8): thẻ chỉ đọc, không form. */
  submitted?: InputValues | undefined;
  onSubmitted?: ((values: InputValues) => void) | undefined;
  /** Mốc "bây giờ" (ms) để tính số phút chờ; mặc định `Date.now()`. */
  now?: number | undefined;
}

interface FieldProps {
  name: string;
  field: InputField;
  value: string;
  error: FieldErrors[string];
  disabled: boolean;
  onChange: (value: string) => void;
}

/** Nhóm nút chọn cho enum ít phương án và boolean (Có / Không). */
function Choices({ name, label, options, value, disabled, invalid, errorId, onChange }: { name: string; label: string; options: { value: string; label: string }[]; value: string; disabled: boolean; invalid: boolean; errorId: string | undefined; onChange: (v: string) => void }) {
  return (
    <fieldset className="ap-field">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="ap-choice">
          <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={disabled} aria-invalid={invalid} aria-describedby={errorId} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Gợi ý miền của ô số nguyên: khoá i18n và tham số, null khi không giới hạn. */
function hintOf(field: InputField): { key: 'input.range' | 'input.atLeast' | 'input.atMost'; min?: number; max?: number } | null {
  if (field.type !== 'integer') return null;
  if (field.min !== undefined && field.max !== undefined) return { key: 'input.range', min: field.min, max: field.max };
  if (field.min !== undefined) return { key: 'input.atLeast', min: field.min };
  return field.max !== undefined ? { key: 'input.atMost', max: field.max } : null;
}

function Field({ name, field, value, error, disabled, onChange }: FieldProps) {
  const { t } = useTranslation('f09');
  const id = useId();
  const label = field.label ?? name;
  const errorId = error === undefined ? undefined : `${id}-error`;
  const hint = hintOf(field);
  const errorText = error === undefined ? null : (
    <p id={errorId} className="ap-error">
      {t(`input.error.${error}`, { min: field.type === 'integer' ? field.min : undefined, max: field.type === 'integer' ? field.max : field.type === 'string' ? stringMax(field) : undefined })}
    </p>
  );
  const common = { id, disabled, 'aria-invalid': error !== undefined, 'aria-describedby': errorId };
  let control;
  if (field.type === 'boolean' || (field.type === 'enum' && field.values.length <= ENUM_RADIO_MAX)) {
    const options = field.type === 'boolean' ? [{ value: 'true', label: t('input.yes') }, { value: 'false', label: t('input.no') }] : field.values.map((v) => ({ value: v, label: v }));
    return (
      <div className="ap-field-wrap">
        <Choices name={id} label={label} options={options} value={value} disabled={disabled} invalid={error !== undefined} errorId={errorId} onChange={onChange} />
        {errorText}
      </div>
    );
  }
  if (field.type === 'enum') {
    control = (
      <select className="sh-input" {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('input.pick')}</option>
        {field.values.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    );
  } else if (field.type === 'string') {
    control = <textarea className="sh-input" {...common} rows={2} maxLength={stringMax(field)} value={value} onChange={(e) => onChange(e.target.value)} />;
  } else {
    control = <input className="sh-input" {...common} type="text" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div className="ap-field-wrap">
      <label htmlFor={id}>
        {label}
        {hint !== null && <span className="ap-hint"> ({t(hint.key, { min: hint.min, max: hint.max })})</span>}
      </label>
      {control}
      {errorText}
    </div>
  );
}

function Answers({ payload, values }: { payload: InputPayload; values: InputValues }) {
  const { t } = useTranslation('f09');
  return (
    <dl className="ap-answers">
      {Object.entries(payload.schema).map(([name, f]) => {
        const v = values[name];
        return (
          <div key={name}>
            <dt>{f.label ?? name}</dt>
            <dd>{v === undefined ? '—' : shownValue(v, t('input.yes'), t('input.no'))}</dd>
          </div>
        );
      })}
    </dl>
  );
}

function InputForm({ approvalId, payload, onSubmitted }: { approvalId: string; payload: InputPayload; onSubmitted: InputCardProps['onSubmitted'] }) {
  const { t } = useTranslation('f09');
  const formRef = useRef<HTMLFormElement>(null);
  const [raw, setRaw] = useState<RawValues>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const { state, submit } = useSubmitInput(approvalId, onSubmitted);
  const locked = state.status === 'sending' || state.status === 'done' || state.status === 'conflict';
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (locked) return;
    const r = checkForm(payload.schema, raw);
    if (r.ok) {
      setErrors({});
      submit(r.values);
      return;
    }
    setErrors(r.errors);
    // Đưa focus về trường lỗi đầu tiên để trình đọc màn hình đọc ngay lỗi đó.
    queueMicrotask(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  };
  return (
    <form ref={formRef} className="ap-form" noValidate onSubmit={onSubmit}>
      {Object.entries(payload.schema).map(([name, field]) => (
        <Field key={name} name={name} field={field} value={raw[name] ?? ''} error={errors[name]} disabled={locked} onChange={(v) => setRaw((r) => ({ ...r, [name]: v }))} />
      ))}
      <p className="ap-buttons">
        <button type="submit" className="sh-btn" disabled={locked}>
          {t('input.submit')}
        </button>
      </p>
      {state.status === 'conflict' && <p role="status">{t('input.conflict')}</p>}
      {state.status === 'failed' && (
        <p role="alert" className="ap-error">
          {t('input.failed', { code: state.error.code })}
        </p>
      )}
    </form>
  );
}

/** Thẻ input. `key={approval.id}`: đổi sang approval khác thì giá trị đã nhập của approval cũ không mang sang. */
export function InputCard(props: InputCardProps) {
  return <InputCardBody key={props.approval.id} {...props} />;
}

function InputCardBody({ approval, payload, submitted, onSubmitted, now }: InputCardProps) {
  const { t } = useTranslation('f09');
  const minutes = waitingMinutes(approval.createdAt, now ?? Date.now());
  return (
    <section className="ap-card" aria-label={t('card.label', { title: approval.title })}>
      <header className="ap-head">
        <h3>{t('card.label', { title: approval.title })}</h3>
        {!submitted && <span className="ap-wait">{t('card.waiting', { count: minutes })}</span>}
      </header>
      <p className="ap-question">{payload.question}</p>
      {submitted ? <Answers payload={payload} values={submitted} /> : <InputForm approvalId={approval.id} payload={payload} onSubmitted={onSubmitted} />}
    </section>
  );
}
