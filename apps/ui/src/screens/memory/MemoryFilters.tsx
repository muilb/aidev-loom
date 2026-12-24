// Thanh lọc màn Memory (F15 R55 phần Phase 2; T-15-17): loại, trạng thái, "cần xác minh", tag, đường dẫn (file hay glob).
// Đổi ô chọn là lọc lại ngay; ô chữ lọc sau khi ngừng gõ (index.tsx).
import { MEMORY_ENTRY_TYPES, MEMORY_STATUSES } from '@aidev/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { EMPTY_DRAFT, TEXT_MAX, isStatusChoice, isTypeChoice, isVerifyChoice, type MemoryDraft } from './filter.ts';

export interface MemoryFiltersProps {
  draft: MemoryDraft;
  onChange(next: MemoryDraft): void;
  tooLong: 'tag' | 'path' | null;
}

export function MemoryFilters({ draft, onChange, tooLong }: MemoryFiltersProps) {
  const { t } = useTranslation('f15');
  const id = useId();
  const set = (patch: Partial<MemoryDraft>) => onChange({ ...draft, ...patch });
  const dirty = JSON.stringify(draft) !== JSON.stringify(EMPTY_DRAFT);
  const text = (key: 'tag' | 'path') => (
    <span className="mm-field">
      <label htmlFor={`${id}-${key}`}>{t(`filter.${key}`)}</label>
      <input
        id={`${id}-${key}`}
        type="text"
        value={draft[key]}
        placeholder={t(`filter.${key}Hint`)}
        aria-invalid={tooLong === key || undefined}
        aria-describedby={tooLong === key ? `${id}-long` : undefined}
        onChange={(e) => set({ [key]: e.target.value })}
      />
    </span>
  );
  return (
    <div className="mm-filters" role="group" aria-label={t('filter.label')}>
      <span className="mm-field">
        <label htmlFor={`${id}-type`}>{t('filter.type')}</label>
        <select id={`${id}-type`} value={draft.type} onChange={(e) => isTypeChoice(e.target.value) && set({ type: e.target.value })}>
          <option value="">{t('filter.any')}</option>
          {MEMORY_ENTRY_TYPES.map((ty) => (
            <option key={ty} value={ty}>
              {ty}
            </option>
          ))}
        </select>
      </span>
      <span className="mm-field">
        <label htmlFor={`${id}-status`}>{t('filter.status')}</label>
        <select id={`${id}-status`} value={draft.status} onChange={(e) => isStatusChoice(e.target.value) && set({ status: e.target.value })}>
          <option value="">{t('filter.any')}</option>
          {MEMORY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </select>
      </span>
      <span className="mm-field">
        <label htmlFor={`${id}-verify`}>{t('filter.needsVerify')}</label>
        <select id={`${id}-verify`} value={draft.needsVerify} onChange={(e) => isVerifyChoice(e.target.value) && set({ needsVerify: e.target.value })}>
          <option value="any">{t('filter.any')}</option>
          <option value="yes">{t('filter.verifyYes')}</option>
          <option value="no">{t('filter.verifyNo')}</option>
        </select>
      </span>
      {text('tag')}
      {text('path')}
      {tooLong !== null && (
        <p id={`${id}-long`} role="alert" className="mm-error">
          {t('filter.tooLong', { max: TEXT_MAX[tooLong] })}
        </p>
      )}
      {dirty && (
        <button type="button" className="sh-btn" onClick={() => onChange(EMPTY_DRAFT)}>
          {t('filter.reset')}
        </button>
      )}
    </div>
  );
}
