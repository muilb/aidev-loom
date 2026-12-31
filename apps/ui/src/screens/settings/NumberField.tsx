// Ô số của Settings › Giới hạn: nhãn, gợi ý và lỗi gắn với ô qua `aria-describedby` + `aria-invalid` (NFR-09).
import { CountInput } from '../../components/CountInput.tsx';

export interface NumberFieldProps {
  id: string;
  label: string;
  value: string;
  hint: string;
  /** Lỗi thay chỗ gợi ý; vắng = hợp lệ. */
  error?: string | undefined;
  onChange(v: string): void;
}

export function NumberField({ id, label, value, hint, error, onChange }: NumberFieldProps) {
  return (
    <div className="st-number">
      <label htmlFor={id}>{label}</label>
      <CountInput id={id} value={value} aria-invalid={error !== undefined} aria-describedby={`${id}-hint`} onChange={onChange} />
      <span id={`${id}-hint`} className={error === undefined ? 'st-hint' : 'st-error'}>
        {error ?? hint}
      </span>
    </div>
  );
}
