// Hai ô nhãn VI / JA của vai trò tuỳ chỉnh (F12 R6c, Q7 của plan F12; T-12-35), dùng ở hộp "Thêm vai trò" và hộp "Sửa nhãn".
// Owner 24/12: chỉ cần một trong hai ô (ô trống bỏ hẳn khoá khi gửi, `toLabel`). Lỗi engine theo `fieldErrors` hiện đúng ô:
// `label.vi` / `label.ja` ở ô đó, `label` (cả nhãn) dưới hai ô.
import type { ApiError } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogField } from '../../components/DialogField.tsx';
import { labelErrors, type LabelFields } from './custom-role-model.ts';

export interface RoleLabelFieldsProps {
  value: LabelFields;
  /** Lỗi của lần lưu gần nhất (`null` khi chưa lưu / lưu được). */
  error: ApiError | null;
  onChange(patch: Partial<LabelFields>): void;
}

export function RoleLabelFields({ value, error, onChange }: RoleLabelFieldsProps) {
  const { t } = useTranslation('f12');
  const id = useId();
  const errors = labelErrors(error);
  const problem = (code: string | undefined) => (code === undefined ? undefined : t('agentSettings.custom.labelError', { code }));
  const shared = [`${id}-hint`, ...(errors.all ? [`${id}-all`] : [])];
  return (
    <div className="sh-dialog-field">
      <div className="sh-dialog-pair">
        <DialogField label={t('agentSettings.custom.labelVi')} error={problem(errors.vi)} describedBy={shared}>
          {(control) => <input {...control} value={value.labelVi} maxLength={60} onChange={(e) => onChange({ labelVi: e.target.value })} />}
        </DialogField>
        <DialogField label={t('agentSettings.custom.labelJa')} error={problem(errors.ja)} describedBy={shared}>
          {(control) => <input {...control} value={value.labelJa} maxLength={60} onChange={(e) => onChange({ labelJa: e.target.value })} />}
        </DialogField>
      </div>
      <p id={`${id}-hint`} className="sh-hint">
        {t('agentSettings.custom.labelHint')}
      </p>
      {errors.all && (
        <p id={`${id}-all`} className="sh-error-line">
          {problem(errors.all)}
        </p>
      )}
    </div>
  );
}
