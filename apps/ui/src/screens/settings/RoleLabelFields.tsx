// Hai ô nhãn VI / JA của vai trò tuỳ chỉnh (F12 R6c, Q7 của plan F12; T-12-35), dùng ở hộp "Thêm vai trò" và hộp "Sửa nhãn".
// Owner 24/12: chỉ cần một trong hai ô (ô trống bỏ hẳn khoá khi gửi, `toLabel`). Lỗi engine theo `fieldErrors` hiện đúng ô:
// `label.vi` / `label.ja` ở ô đó, `label` (cả nhãn) dưới hai ô.
import type { ApiError } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { labelErrors, type LabelFields } from './custom-role-model.ts';

export interface RoleLabelFieldsProps {
  value: LabelFields;
  /** Lỗi của lần lưu gần nhất (`null` khi chưa lưu / lưu được). */
  error: ApiError | null;
  onChange(patch: Partial<LabelFields>): void;
}

function LabelInput({ id, label, value, error, describedBy, onChange }: { id: string; label: string; value: string; error: string | undefined; describedBy: string[]; onChange(v: string): void }) {
  const { t } = useTranslation('f12');
  const ids = [...(error ? [`${id}-error`] : []), ...describedBy];
  return (
    <p>
      <label htmlFor={id}>{label}</label>{' '}
      <input className="sh-input" id={id} value={value} maxLength={60} aria-invalid={error !== undefined} aria-describedby={ids.length > 0 ? ids.join(' ') : undefined} onChange={(e) => onChange(e.target.value)} />
      {error && (
        <span id={`${id}-error`} className="st-error">
          {' '}
          {t('agentSettings.custom.labelError', { code: error })}
        </span>
      )}
    </p>
  );
}

export function RoleLabelFields({ value, error, onChange }: RoleLabelFieldsProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const errors = labelErrors(error);
  const shared = [`${id}-hint`, ...(errors.all ? [`${id}-all`] : [])];
  return (
    <>
      <LabelInput id={`${id}-vi`} label={t('agentSettings.custom.labelVi')} value={value.labelVi} error={errors.vi} describedBy={shared} onChange={(labelVi) => onChange({ labelVi })} />
      <LabelInput id={`${id}-ja`} label={t('agentSettings.custom.labelJa')} value={value.labelJa} error={errors.ja} describedBy={shared} onChange={(labelJa) => onChange({ labelJa })} />
      <p id={`${id}-hint`} className="st-hint">
        {t('agentSettings.custom.labelHint')}
      </p>
      {errors.all && (
        <p id={`${id}-all`} className="st-error">
          {t('agentSettings.custom.labelError', { code: errors.all })}
        </p>
      )}
    </>
  );
}
