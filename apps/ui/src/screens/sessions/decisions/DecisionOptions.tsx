// Thanh xác suất của mọi phương án trên thẻ quyết định (F03 R11, khung F14 §5): giá trị nguyên như bản ghi (AC-03-09),
// nhãn được chọn có dấu ✓ kèm ngưỡng, vạch ngưỡng trên mọi thanh. Chữ từ engine là dữ liệu: hiện ký tự vô hình.
import type { DecisionListItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { ProbabilityBar } from '../../../components/ProbabilityBar.tsx';
import { visibleName } from '../common/visibleText.ts';
import { fullProbability, type OptionRow } from './model.ts';

/** `rows` = `optionRows(record)`, nơi dùng tính một lần (thẻ còn cần biết có hàng hay không). */
export function DecisionOptions({ record: d, rows }: { record: DecisionListItem; rows: readonly OptionRow[] }) {
  const { t } = useTranslation('f03');
  if (rows.length === 0) return null;
  return (
    <ul className="dc-options" aria-label={t('decision.probabilities')}>
      {rows.map((o) => {
        const chosen = o.label === d.label;
        return (
          <li key={o.label} className={chosen ? 'dc-chosen' : undefined} data-option={o.label}>
            <bdi className="dc-opt">{visibleName(o.label)}</bdi>
            <ProbabilityBar p={o.probability} threshold={d.threshold} className="dc-bar" thresholdClassName="dc-th" />
            <span className="dc-num">{o.probability === null ? '—' : fullProbability(o.probability)}</span>
            {chosen && (
              <span className="dc-mark">
                <span aria-hidden="true">✓ </span>
                {d.threshold === null ? t('decision.chosen') : `${t('decision.chosen')} (${t('decision.thresholdMark', { value: fullProbability(d.threshold) })})`}
              </span>
            )}
            {o.description !== null && o.description !== '' && <bdi className="dc-desc">{visibleName(o.description)}</bdi>}
          </li>
        );
      })}
    </ul>
  );
}
