// Một trường của hộp thoại (T-12-59): nhãn trên ô, ô rộng hết khung, gợi ý và lỗi sát dưới ô, nối với ô cho trình đọc màn hình (NFR-09).
import { useId, type ReactNode } from 'react';

/** Trải thẳng vào `input`, `select` hoặc `textarea`. */
export interface FieldControl {
  id: string;
  className: string;
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

export interface DialogFieldProps {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  /** Id của chú thích dùng chung cho nhiều ô, nằm ngoài trường này. */
  describedBy?: readonly string[] | undefined;
  children(control: FieldControl): ReactNode;
}

export function DialogField({ label, hint, error, describedBy = [], children }: DialogFieldProps) {
  const id = useId();
  const notes = [...(error === undefined ? [] : [`${id}-error`]), ...(hint === undefined ? [] : [`${id}-hint`]), ...describedBy];
  return (
    <div className="sh-dialog-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, className: 'sh-input', 'aria-invalid': error !== undefined, 'aria-describedby': notes.length > 0 ? notes.join(' ') : undefined })}
      {error !== undefined && (
        <span id={`${id}-error`} className="sh-error-line">
          {error}
        </span>
      )}
      {hint !== undefined && (
        <span id={`${id}-hint`} className="sh-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
