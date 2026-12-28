// Thanh lọc màn Memory (F15 R55 phần Phase 2; T-15-17): loại, trạng thái, "cần xác minh", tag, đường dẫn (file hay glob).
// Ô tag và nút "Lọc" trên một dòng; các bộ lọc còn lại nằm trong nút, nút hiện số bộ lọc đang đặt (T-15-29).
// Đổi ô chọn là lọc lại ngay; ô chữ lọc sau khi ngừng gõ (index.tsx).
import { MEMORY_ENTRY_TYPES, MEMORY_STATUSES } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EMPTY_DRAFT, TEXT_MAX, hiddenFilterCount, isStatusChoice, isTypeChoice, isVerifyChoice, type MemoryDraft } from './filter.ts';

export interface MemoryFiltersProps {
  draft: MemoryDraft;
  onChange(next: MemoryDraft): void;
  tooLong: 'tag' | 'path' | null;
}

export function MemoryFilters({ draft, onChange, tooLong }: MemoryFiltersProps) {
  const { t } = useTranslation('f15');
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  // Đường dẫn quá dài thì giữ khung mở: ô đang lỗi không được ẩn.
  const open = expanded || tooLong === 'path';
  const count = hiddenFilterCount(draft);
  const set = (patch: Partial<MemoryDraft>) => onChange({ ...draft, ...patch });
  const dirty = JSON.stringify(draft) !== JSON.stringify(EMPTY_DRAFT);
  const text = (key: 'tag' | 'path') => (
    <span className="mm-field">
      <label htmlFor={`${id}-${key}`}>{t(`filter.${key}`)}</label>
      <input
        id={`${id}-${key}`}
        type="text"
        className="sh-input"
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
      <div className="mm-filter-row">
        {text('tag')}
        <button type="button" className="sh-btn" aria-expanded={open} aria-controls={`${id}-more`} onClick={() => setExpanded(!open)}>
          {count > 0 ? t('filter.openCount', { n: count }) : t('filter.open')}
        </button>
      </div>
      <div id={`${id}-more`} className="mm-filter-more" hidden={!open}>
        <span className="mm-field">
          <label htmlFor={`${id}-type`}>{t('filter.type')}</label>
          <select className="sh-input" id={`${id}-type`} value={draft.type} onChange={(e) => isTypeChoice(e.target.value) && set({ type: e.target.value })}>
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
          <select className="sh-input" id={`${id}-status`} value={draft.status} onChange={(e) => isStatusChoice(e.target.value) && set({ status: e.target.value })}>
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
          <select className="sh-input" id={`${id}-verify`} value={draft.needsVerify} onChange={(e) => isVerifyChoice(e.target.value) && set({ needsVerify: e.target.value })}>
            <option value="any">{t('filter.any')}</option>
            <option value="yes">{t('filter.verifyYes')}</option>
            <option value="no">{t('filter.verifyNo')}</option>
          </select>
        </span>
        {text('path')}
      </div>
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
