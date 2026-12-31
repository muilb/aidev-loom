// Token đã dùng trong 24 giờ, riêng từng loại (F12 R9; quy tắc tính budget 02 §14.2). Nguồn: `usage.report` (T-13-09).
// `input` của provider đã gồm cả phần cache → cột "Input không cache" = input − đọc cache − ghi cache.
import type { UsageRow } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { whileOpen } from '../../engine/while-open.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { useProviderText } from './ProviderList.tsx';

const DAY_MS = 24 * 60 * 60 * 1000;

const COLUMNS = [
  ['input', (r: UsageRow) => Math.max(0, r.input - r.cacheRead - r.cacheWrite)],
  ['cacheWrite', (r: UsageRow) => r.cacheWrite],
  ['cacheRead', (r: UsageRow) => r.cacheRead],
  ['output', (r: UsageRow) => r.output],
  ['budget', (r: UsageRow) => r.budgetTokens],
] as const;

function UsageTable({ rows, total, labelId }: { rows: readonly UsageRow[]; total: UsageRow; labelId: string }) {
  const { t, i18n } = useTranslation('f12');
  const text = useProviderText();
  const nf = new Intl.NumberFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'));
  const line = (key: string, label: string, r: UsageRow) => (
    <tr key={key}>
      <th scope="row">{label}</th>
      {COLUMNS.map(([c, value]) => (
        <td key={c}>{nf.format(value(r))}</td>
      ))}
    </tr>
  );
  return (
    <div className="st-table-wrap">
      <table className="st-table" aria-labelledby={labelId}>
        <thead>
          <tr>
            <th scope="col">{t('limits.usage.provider')}</th>
            {COLUMNS.map(([c]) => (
              <th key={c} scope="col">
                {t(`limits.usage.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows.map((r) => line(r.key, text(`provider.${r.key}`, r.key), r))}</tbody>
        {rows.length > 1 && <tfoot>{line('total', t('limits.usage.total'), total)}</tfoot>}
      </table>
    </div>
  );
}

export function TokenUsage() {
  const { t } = useTranslation('f12');
  const id = useId();
  const engine = useEngine();
  const q = useQuery({
    queryKey: ['usage.report', 'provider', '24h'],
    ...whileOpen(() => {
      const to = Date.now();
      return engine.call('usage.report', { groupBy: 'provider', range: { from: to - DAY_MS, to } });
    }),
  });
  const code = q.isError ? toApiError(q.error).code : null;
  return (
    <section className="st-group" aria-labelledby={id}>
      <h3 id={id}>{t('limits.usage.title')}</h3>
      <p className="st-hint">{t('limits.usage.rule')}</p>
      {code !== null ? (
        <p className={code === 'unsupported' ? 'st-hint' : 'st-error'}>{code === 'unsupported' ? t('limits.usage.unavailable') : t('limits.usage.loadError', { code })}</p>
      ) : !q.data ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : q.data.rows.length === 0 ? (
        <p className="st-hint">{t('limits.usage.empty')}</p>
      ) : (
        <UsageTable rows={q.data.rows} total={q.data.total} labelId={id} />
      )}
    </section>
  );
}
