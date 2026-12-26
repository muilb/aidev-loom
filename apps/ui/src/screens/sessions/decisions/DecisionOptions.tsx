// Câu hỏi và thanh xác suất của mọi phương án trên thẻ quyết định (F03 R11, khung F14 §5): giá trị nguyên như bản ghi
// (AC-03-09), nhãn được chọn có dấu ✓ kèm ngưỡng, vạch ngưỡng trên mọi thanh. Chữ từ engine là dữ liệu: hiện ký tự vô hình.
import type { DecisionListItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../common/visibleText.ts';
import { fullProbability, optionRows } from './model.ts';

export function DecisionQuestion({ question }: { question: NonNullable<DecisionListItem['question']> }) {
  const { t } = useTranslation('f03');
  return (
    <p className="dc-question">
      <span className="dc-kind">
        {t('decision.question')} · {t(`f12:jev.test.kind.${question.type}`)}
      </span>{' '}
      <bdi>{visibleName(question.instructions)}</bdi>
    </p>
  );
}

export function DecisionOptions({ record: d }: { record: DecisionListItem }) {
  const { t } = useTranslation('f03');
  const rows = optionRows(d);
  if (rows.length === 0) return null;
  return (
    <ul className="dc-options" aria-label={t('decision.probabilities')}>
      {rows.map((o) => {
        const chosen = o.label === d.label;
        return (
          <li key={o.label} className={chosen ? 'dc-chosen' : undefined} data-option={o.label}>
            <bdi className="dc-opt">{visibleName(o.label)}</bdi>
            <span className="dc-bar" aria-hidden="true">
              {o.probability !== null && <span style={{ inlineSize: `${o.probability * 100}%` }} />}
              {d.threshold !== null && <i className="dc-th" style={{ insetInlineStart: `${d.threshold * 100}%` }} />}
            </span>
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
