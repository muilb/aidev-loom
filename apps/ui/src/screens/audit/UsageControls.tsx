// Các ô chọn của báo cáo usage ở sidebar màn Audit (F13 R7, T-13-26): nhóm theo + khoảng ngày địa phương.
import { USAGE_GROUP_BY, type UsageGroupBy } from '@aidev/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { defaultUsageDraft, toUsageRange, type UsageDraft, type UsageRange } from './usage-model.ts';

export const RANGE_ERROR = { rangeInvalid: 'filter.rangeInvalid', rangeTooLong: 'usage.rangeTooLong' } as const;

export interface UsageOptions {
  draft: UsageDraft;
  res: UsageRange;
  onChange(next: UsageDraft): void;
  /** Gọi mỗi lần mở báo cáo: chưa đổi ô nào thì khoảng mặc định tính lại, app để qua ngày vẫn đúng "hôm nay". */
  opened(): void;
}

export function useUsageOptions(): UsageOptions {
  const [changed, setChanged] = useState<UsageDraft | null>(null);
  const [initial, setInitial] = useState(() => defaultUsageDraft(new Date()));
  const draft = changed ?? initial;
  return { draft, res: toUsageRange(draft, new Date()), onChange: setChanged, opened: () => setInitial(defaultUsageDraft(new Date())) };
}

export function UsageControls({ options }: { options: UsageOptions }) {
  const { t } = useTranslation('f13');
  const id = useId();
  const { draft, onChange } = options;
  const error = options.res.ok ? null : options.res.error;
  const invalid = error !== null;
  return (
    <div className="au-filters" role="group" aria-label={t('usage.options')}>
      <span className="au-field">
        <label htmlFor={`${id}-group`}>{t('usage.groupBy.label')}</label>
        <select id={`${id}-group`} value={draft.groupBy} onChange={(e) => onChange({ ...draft, groupBy: e.target.value as UsageGroupBy })}>
          {USAGE_GROUP_BY.map((g) => (
            <option key={g} value={g}>
              {t(`usage.groupBy.${g}`)}
            </option>
          ))}
        </select>
      </span>
      <span className="au-field">
        <label htmlFor={`${id}-from`}>{t('filter.from')}</label>
        <input id={`${id}-from`} type="date" value={draft.from} onChange={(e) => onChange({ ...draft, from: e.target.value })} />
        <label htmlFor={`${id}-to`}>{t('filter.to')}</label>
        <input
          id={`${id}-to`}
          type="date"
          value={draft.to}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-range` : undefined}
          onChange={(e) => onChange({ ...draft, to: e.target.value })}
        />
      </span>
      {error !== null && (
        <p id={`${id}-range`} role="alert" className="au-error">
          {t(RANGE_ERROR[error])}
        </p>
      )}
    </div>
  );
}
