// Ba bảng của báo cáo usage (F13 R7, T-13-17): token + chi phí theo nhóm, Jev theo điểm quyết định, Memory (F15 R47–R48).
import { DECISION_SOURCES, type UsageGroupBy, type UsageReport, type UsageRow } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../sessions/common/visibleText.ts';
import { UsageKey } from './UsageKey.tsx';
import { USAGE_ROWS_MAX, cutTurns } from './usage-model.ts';
import { useUsageFormats, type UsageFormats } from './useUsageFormats.ts';

function Table({ labelId, cols, children }: { labelId: string; cols: readonly string[]; children: ReactNode }) {
  return (
    <table className="au-table au-usage-table" aria-labelledby={labelId}>
      <thead>
        <tr>
          {cols.map((c) => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      {children}
    </table>
  );
}

/** Nhóm có cả lượt có và không có chi phí cũng ghi phần chưa gồm: số tiền của dòng đó là số thiếu. */
function Cost({ r, total, fmt }: { r: UsageRow; total: boolean; fmt: UsageFormats }) {
  const { t } = useTranslation('f13');
  const note = r.turnsWithoutCost > 0 && (total || r.costUsd !== null);
  return (
    <td>
      {fmt.cost(r.costUsd)}
      {note && <span className="au-usage-sub">{t('usage.withoutCost', { n: fmt.count(r.turnsWithoutCost) })}</span>}
    </td>
  );
}

/** Thanh so sánh: dài theo nhóm lớn nhất. Chỉ để nhìn, số đứng ngay cạnh nên trình đọc màn hình bỏ qua. */
function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span className="au-usage-bar" aria-hidden="true">
      {value > 0 && <span style={{ width: `${(value / max) * 100}%` }} />}
    </span>
  );
}

/** `max` vắng = không có thanh (dòng Tổng). */
function TokenRow({ r, name, total = false, max, fmt }: { r: UsageRow; name: ReactNode; total?: boolean; max?: number; fmt: UsageFormats }) {
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{fmt.count(r.turns)}</td>
      <td>
        {fmt.count(r.budgetTokens)}
        {max !== undefined && <Bar value={r.budgetTokens} max={max} />}
      </td>
      <td>{fmt.count(r.input)}</td>
      <td>{fmt.count(r.output)}</td>
      <td>{fmt.count(r.cacheRead)}</td>
      <td>{fmt.count(r.cacheWrite)}</td>
      <Cost r={r} total={total} fmt={fmt} />
    </tr>
  );
}

/**
 * Dòng Tổng đứng đầu: bảng có tới 500 nhóm, để cuối thì phải cuộn hết mới thấy. `input` thô của provider đã gồm phần cache
 * (02 §14.2) nên nhãn ghi rõ, khác cột "Input không cache" ở Settings › Giới hạn.
 */
export function TokenTable({ groupBy, report }: { groupBy: UsageGroupBy; report: UsageReport }) {
  const { t } = useTranslation('f13');
  const fmt = useUsageFormats();
  const id = useId();
  const cut = cutTurns(report);
  const max = Math.max(...report.rows.map((r) => r.budgetTokens));
  const cols = [
    t(`usage.groupBy.${groupBy}`), t('usage.col.turns'), t('f12:limits.usage.budget'), t('usage.col.input'), t('f12:limits.usage.output'),
    t('f12:limits.usage.cacheRead'), t('f12:limits.usage.cacheWrite'), t('usage.col.cost'),
  ];
  return (
    <section className="au-usage-tokens" aria-labelledby={id}>
      <h3 id={id}>{t('usage.tokens')}</h3>
      <p className="au-note">{t('f12:limits.usage.rule')}</p>
      {report.rows.length === 0 ? (
        <p role="status">{t('usage.empty')}</p>
      ) : (
        <>
          {cut > 0 && (
            <p role="status" className="au-usage-cut">
              {t('usage.cut', { max: fmt.count(USAGE_ROWS_MAX), n: fmt.count(cut) })}
            </p>
          )}
          <Table labelId={id} cols={cols}>
            <tbody className="au-usage-total">
              <TokenRow r={report.total} name={t('usage.total')} total fmt={fmt} />
            </tbody>
            <tbody>
              {report.rows.map((r) => (
                <TokenRow key={r.key} r={r} name={<UsageKey groupBy={groupBy} value={r.key} fmt={fmt} />} max={max} fmt={fmt} />
              ))}
            </tbody>
          </Table>
        </>
      )}
    </section>
  );
}

export function JevTable({ points }: { points: UsageReport['jev']['byPoint'] }) {
  const { t } = useTranslation('f13');
  const fmt = useUsageFormats();
  const id = useId();
  const cols = [
    t('f12:jev.points.col.point'), t('usage.jev.calls'), t('usage.jev.inputTokens'),
    ...DECISION_SOURCES.map((s) => t(`f12:jev.points.recent.source.${s}`)), t('usage.jev.p50'), t('usage.jev.p95'),
  ];
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{t('usage.jev.title')}</h3>
      {points.length === 0 ? (
        <p className="au-note">{t('usage.jev.empty')}</p>
      ) : (
        <Table labelId={id} cols={cols}>
          <tbody>
            {points.map((p) => (
              <tr key={p.point}>
                <th scope="row">
                  {/* Bước `decide` của workflow (`step:<id>`) không có tên riêng: chỉ hiện id. */}
                  {!p.point.startsWith('step:') && t(`f12:jev.points.name.${p.point}`)}
                  <code className="au-usage-sub">{visibleName(p.point)}</code>
                </th>
                <td>{fmt.count(p.calls)}</td>
                <td>{fmt.count(p.inputTokens)}</td>
                {DECISION_SOURCES.map((s) => (
                  <td key={s}>
                    {fmt.share(p.calls === 0 ? null : p.sources[s] / p.calls)}
                    <span className="au-usage-sub">{t('usage.jev.times', { n: fmt.count(p.sources[s]) })}</span>
                  </td>
                ))}
                <td>{fmt.latency(p.p50Ms)}</td>
                <td>{fmt.latency(p.p95Ms)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

/**
 * Contract chỉ có số Memory của cả khoảng, không có theo nhóm, nên Memory là bảng riêng thay vì một cột của bảng token. Mỗi
 * dòng ghi bằng chữ là "ước lượng" hay "đo chính xác" (AC-15-30); tỉ lệ tính từ số ước lượng nên cũng là ước lượng.
 */
export function MemoryTable({ memory: m }: { memory: UsageReport['memory'] }) {
  const { t } = useTranslation('f13');
  const fmt = useUsageFormats();
  const id = useId();
  const rows = [
    ['inject', fmt.count(m.injectTokensEst), 'estimate'],
    ['read', fmt.count(m.readTokensEst), 'estimate'],
    ['consolidate', fmt.count(m.consolidateTokens), 'exact'],
    ['decision', fmt.count(m.decisionTokens), 'exact'],
    ['share', fmt.share(m.shareOfBudgetTokens), 'estimate'],
  ] as const;
  return (
    <section className="au-usage-memory" aria-labelledby={id}>
      <h3 id={id}>{t('usage.memory.title')}</h3>
      <Table labelId={id} cols={[t('usage.memory.item'), t('usage.memory.value'), t('usage.memory.measure')]}>
        <tbody>
          {rows.map(([k, value, measure]) => (
            <tr key={k}>
              <th scope="row">{t(`usage.memory.${k}`)}</th>
              <td>{value}</td>
              <td>{t(`usage.memory.${measure}`)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}
