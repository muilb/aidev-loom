// Báo cáo usage của màn Audit (F13 R7, §5; T-13-17): các ô chọn ở sidebar (`UsageControls.tsx`) → `usage.report`. Engine tính trên
// mọi project (contract không có bộ lọc project), nên không dùng thanh lọc của danh sách event. Đổi ô nào là đọc lại ngay.
import type { UsageGroupBy } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { JevTable, MemoryTable, TokenTable } from './UsageTables.tsx';
import type { UsageOptions } from './UsageControls.tsx';
import type { UsageRange } from './usage-model.ts';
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

export function UsageReport({ options: { draft: d, res } }: { options: UsageOptions }) {
  const { t } = useTranslation('f13');
  const id = useId();
  const q = useUsageReport(d.groupBy, res);
  return (
    <section className="au-usage" aria-labelledby={id}>
      <h2 id={id}>{t('usage.title')}</h2>
      <p className="au-note">{t('usage.scope')}</p>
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
