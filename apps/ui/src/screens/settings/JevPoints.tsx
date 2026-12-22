// Settings › Jev: danh sách điểm quyết định built-in (F12 R21, F14 §4.4; T-12-40). Ngưỡng và chế độ chỉ xem (đổi bằng ADR), tỉ lệ tự
// quyết / lên người trong 30 ngày tính từ số đếm của `decisions.status`; "Quyết định gần đây" mở `decisions.list` của điểm đó.
import { DECISION_POINT_STATS_DAYS, type BuiltinDecisionPoint, type DecisionListItem, type DecisionsStatus } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';
import { intlLocale, isLanguage } from '../../i18n/i18n.ts';
import { formatThreshold, pointRates } from './jev-playground-model.ts';

/** Số dòng mỗi lần đọc `decisions.list` (trần của contract 500). */
export const RECENT_LIMIT = 20;

function useLocale() {
  const { i18n } = useTranslation();
  return intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi');
}

function RecentRow({ item }: { item: DecisionListItem }) {
  const { t } = useTranslation('f12');
  const locale = useLocale();
  const pf = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  return (
    <tr>
      <th scope="row">{new Date(item.createdAt).toLocaleString(locale)}</th>
      <td>{item.label === null ? '—' : <code>{item.label}</code>}</td>
      <td>{item.probability === null ? '—' : pf.format(item.probability)}</td>
      <td>
        {t(`jev.points.recent.source.${item.source}`)}
        {item.cause !== null && ` · ${t(`jev.points.recent.cause.${item.cause}`)}`}
        {item.error !== null && ` · ${t(`jev.probe.error.${item.error.code}`)}`}
      </td>
      <td>{item.model === null ? '—' : <code>{item.model}</code>}</td>
    </tr>
  );
}

/** Quyết định gần đây của một điểm, mới nhất trước; chỉ đọc khi hộp mở. */
function Recent({ point }: { point: BuiltinDecisionPoint }) {
  const { t } = useTranslation('f12');
  const engine = useEngine();
  const q = useQuery({ queryKey: ['decisions.list', { point, limit: RECENT_LIMIT }], queryFn: () => engine.call('decisions.list', { point, limit: RECENT_LIMIT }) });
  if (q.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (q.isError) {
    return (
      <p className="st-error" role="alert">
        {t('jev.points.recent.loadError', { code: toApiError(q.error).code })}
      </p>
    );
  }
  if (q.data.items.length === 0) return <p>{t('jev.points.recent.empty')}</p>;
  return (
    <div className="st-table-wrap">
      <table className="st-table">
        <thead>
          <tr>
            {(['time', 'label', 'probability', 'by', 'model'] as const).map((c) => (
              <th key={c} scope="col">
                {t(`jev.points.recent.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {q.data.items.map((item) => (
            <RecentRow key={item.id} item={item} />
          ))}
        </tbody>
      </table>
      {q.data.nextCursor !== null && <p className="st-hint">{t('jev.points.recent.more', { n: RECENT_LIMIT })}</p>}
    </div>
  );
}

function RecentButton({ point }: { point: BuiltinDecisionPoint }) {
  const { t } = useTranslation('f12');
  const [open, setOpen] = useState(false);
  const name = t(`jev.points.name.${point}`);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" aria-label={t('jev.points.recent.openFor', { name })}>
          {t('jev.points.recent.open')}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="st-overlay" />
        <Dialog.Content className="st-dialog st-dialog-wide">
          <Dialog.Title>{t('jev.points.recent.title', { name })}</Dialog.Title>
          <Dialog.Description className="st-hint">{t('jev.points.recent.hint', { n: RECENT_LIMIT })}</Dialog.Description>
          {open && <Recent point={point} />}
          <div className="st-actions">
            <Dialog.Close asChild>
              <button type="button">{t('jev.points.recent.close')}</button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PointRow({ p }: { p: DecisionsStatus['points'][number] }) {
  const { t } = useTranslation('f12');
  const nf = new Intl.NumberFormat(useLocale());
  const rates = pointRates(p);
  return (
    <tr>
      <th scope="row">
        {t(`jev.points.name.${p.point}`)}
        <br />
        <code className="st-hint">{p.point}</code>
      </th>
      <td>{p.threshold === null ? t('jev.points.noThreshold') : formatThreshold(p.threshold)}</td>
      <td>{t(`jev.points.mode.${p.mode}`)}</td>
      <td>{rates === null ? t('jev.points.none') : t('jev.points.rate', { pct: rates.auto, n: nf.format(p.auto30d) })}</td>
      <td>{rates === null ? t('jev.points.none') : t('jev.points.rate', { pct: rates.escalated, n: nf.format(p.escalated30d) })}</td>
      <td>
        <RecentButton point={p.point} />
      </td>
    </tr>
  );
}

export function JevPoints({ points }: { points: DecisionsStatus['points'] }) {
  const { t } = useTranslation('f12');
  const id = useId();
  return (
    <section className="st-group" aria-labelledby={id}>
      <h3 id={id}>{t('jev.points.title')}</h3>
      <p className="st-hint">{t('jev.points.hint', { days: DECISION_POINT_STATS_DAYS })}</p>
      <div className="st-table-wrap">
        <table className="st-table" aria-labelledby={id}>
          <thead>
            <tr>
              {(['point', 'threshold', 'mode', 'auto', 'escalated', 'recent'] as const).map((c) => (
                <th key={c} scope="col">
                  {t(`jev.points.col.${c}`, { days: DECISION_POINT_STATS_DAYS })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <PointRow key={p.point} p={p} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
