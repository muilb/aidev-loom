// Báo cáo usage của màn Audit (F13 R7, §5; T-13-17): nhóm theo + khoảng ngày địa phương → `usage.report`. Engine tính trên
// mọi project (contract không có bộ lọc project), nên không dùng thanh lọc của danh sách event. Đổi ô nào là đọc lại ngay.
import { USAGE_GROUP_BY, type UsageGroupBy } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { JevTable, MemoryTable, TokenTable } from './UsageTables.tsx';
import { defaultUsageDraft, toUsageRange, type UsageDraft, type UsageRange } from './usage-model.ts';
import './usage.css';

function useUsageReport(groupBy: UsageGroupBy, res: UsageRange) {
  const engine = useEngine();
  const range = res.ok ? res.range : null;
  return useQuery({
    queryKey: ['usage.report', groupBy, range],
    enabled: range !== null,
    queryFn: () => engine.call('usage.report', { groupBy, range: range ?? { from: 0, to: 0 } }),
    staleTime: 0,
  });
}

function Controls({ draft, onChange, error }: { draft: UsageDraft; onChange(next: UsageDraft): void; error: 'rangeInvalid' | 'rangeTooLong' | null }) {
  const { t } = useTranslation('f13');
  const id = useId();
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
          {t(error === 'rangeInvalid' ? 'filter.rangeInvalid' : 'usage.rangeTooLong')}
        </p>
      )}
    </div>
  );
}

/** `draft` null = chưa đổi ô nào: khoảng mặc định tính lại mỗi lần mở báo cáo, app để qua ngày vẫn đúng "hôm nay". */
export function UsageReport({ draft, onChange }: { draft: UsageDraft | null; onChange(next: UsageDraft): void }) {
  const { t } = useTranslation('f13');
  const id = useId();
  const [initial] = useState(() => defaultUsageDraft(new Date()));
  const d = draft ?? initial;
  const res = toUsageRange(d, new Date());
  const q = useUsageReport(d.groupBy, res);
  return (
    <section className="au-usage" aria-labelledby={id}>
      <h2 id={id}>{t('usage.title')}</h2>
      <p className="au-note">{t('usage.scope')}</p>
      <Controls draft={d} onChange={onChange} error={res.ok ? null : res.error} />
      {res.ok && q.error && (
        <p className="au-error" role="alert">
          {t('usage.loadFailed', { code: toApiError(q.error).code })}{' '}
          <button type="button" className="sh-btn" disabled={q.isFetching} onClick={() => void q.refetch()}>
            {t('list.retry')}
          </button>
        </p>
      )}
      {res.ok && q.isPending && <p role="status">{t('common:status.loading')}</p>}
      {res.ok && q.data && (
        <>
          <TokenTable groupBy={d.groupBy} report={q.data} />
          <JevTable points={q.data.jev.byPoint} />
          <MemoryTable memory={q.data.memory} />
        </>
      )}
    </section>
  );
}
