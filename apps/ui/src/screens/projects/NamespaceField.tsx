// Namespace `<user>` của branch `aidev/<user>/…` (F12 R3c, F10 R1; AC-12-32): slug ≤ 20 ký tự. Sai → lỗi tại trường kèm
// gợi ý slug, không gọi engine. Để trống = tự xác định; engine chưa trả namespace tự xác định được là gì nên nói rõ cách tính.
// Lưu cùng nút với tên và branch base ở `OverviewTab.tsx`.
import { BRANCH_LIMITS, NamespaceSchema, isWindowsReservedName, suggestNamespace } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Field } from './Card.tsx';

export const namespaceValid = (text: string) => text.trim() === '' || NamespaceSchema.safeParse(text.trim()).success;

export function NamespaceField({ text, showError, onChange }: { text: string; showError: boolean; onChange(next: string): void }) {
  const { t } = useTranslation('f12');
  const id = useId();
  const value = text.trim();
  const valid = namespaceValid(text);
  const suggestion = valid ? null : suggestNamespace(value);
  return (
    <Field label={t('projects.namespace.label')} htmlFor={`${id}-ns`}>
      <input
        id={`${id}-ns`}
        className="sh-input"
        type="text"
        value={text}
        maxLength={200}
        spellCheck={false}
        aria-invalid={showError || undefined}
        aria-describedby={`${id}-hint${showError ? ` ${id}-err` : ''}`}
        onChange={(e) => onChange(e.target.value)}
      />
      {suggestion !== null && (
        <button type="button" className="sh-btn" onClick={() => onChange(suggestion)}>
          {t('projects.namespace.use', { slug: suggestion })}
        </button>
      )}
      {showError && (
        <p id={`${id}-err`} className="pj-error" role="alert">
          {isWindowsReservedName(value) ? t('projects.namespace.reserved') : t('projects.namespace.invalid', { max: BRANCH_LIMITS.user })}
        </p>
      )}
      <p id={`${id}-hint`} className="sh-hint">
        {value !== '' && valid ? t('projects.namespace.preview', { prefix: `aidev/${value}/` }) : t('projects.namespace.auto')}
      </p>
    </Field>
  );
}
