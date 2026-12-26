// Thẻ quyết định (F03 R11, F14 §5): một bản ghi `decisions`, chỉ đọc, mọi số đúng như bản ghi (AC-03-09). Dùng chung cho
// bước `decide` (dải bước) và mọi điểm trong tab Sự kiện; tên điểm lấy theo dữ liệu, thẻ không biết riêng điểm nào.
// Câu hỏi (`DecisionQuestion`), thanh xác suất mọi phương án (`DecisionOptions`; khi có thì hàng "Xác suất" chỉ hiện số,
// không vẽ thanh thứ hai) và "Xem state đã gửi" (`SentState`, đọc `decisions.get` khi bấm).
// Engine cũ không trả các trường đó → thẻ như trước: chỉ xác suất của nhãn được chọn, không có nút.
import { BUILTIN_DECISION_POINTS, type DecisionListItem } from '@aidev/contracts';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../common/visibleText.ts';
import { ProbabilityBar } from '../../../components/ProbabilityBar.tsx';
import { DecisionOptions } from './DecisionOptions.tsx';
import { DecisionQuestion } from './DecisionQuestion.tsx';
import { fullProbability, optionRows } from './model.ts';
import { SentState } from './SentState.tsx';
import './decisions.css';

const NONE = '—';

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Xác suất của nhãn được chọn. `bar = false` khi `DecisionOptions` đã vẽ thanh cho nhãn này: chỉ hiện số. */
function Probability({ p, bar }: { p: number; bar: boolean }) {
  return (
    <span className="dc-prob">
      {bar && <ProbabilityBar p={p} className="dc-bar" />}
      {fullProbability(p)}
    </span>
  );
}

function ProviderError({ error }: { error: NonNullable<DecisionListItem['error']> }) {
  const { t } = useTranslation('f03');
  return (
    <>
      {t(`f12:jev.probe.error.${error.code}`)} <code>{error.status === null ? error.code : `${error.code} · HTTP ${error.status}`}</code>
      {error.requestId !== null && <bdi> {t('f12:jev.probe.requestId', { id: visibleName(error.requestId) })}</bdi>}
      {error.message !== '' && (
        <>
          <br />
          <bdi>{visibleName(error.message)}</bdi>
        </>
      )}
    </>
  );
}

export function DecisionRecordCard({ record: d }: { record: DecisionListItem }) {
  const { t } = useTranslation('f03');
  const id = useId();
  const builtin = BUILTIN_DECISION_POINTS.find((p) => p === d.point);
  const rows = optionRows(d);
  return (
    <section className="dc-card" aria-labelledby={id} data-decision={d.id}>
      <h3 id={id}>
        {builtin === undefined ? <bdi>{d.point.replace(/^step:/, '')}</bdi> : t(`f12:jev.points.name.${builtin}`)} <code>{builtin ?? 'decide'}</code>
      </h3>
      {d.question && <DecisionQuestion question={d.question} />}
      <DecisionOptions record={d} rows={rows} />
      <dl className="dc-rows">
        <Row name={t('f12:jev.points.recent.label')}>{d.label === null ? t('decision.noLabel') : <bdi className="dc-label">{visibleName(d.label)}</bdi>}</Row>
        <Row name={t('f12:jev.points.recent.probability')}>{d.probability === null ? NONE : <Probability p={d.probability} bar={rows.length === 0} />}</Row>
        <Row name={t('f12:jev.points.col.threshold')}>{d.threshold === null ? NONE : fullProbability(d.threshold)}</Row>
        {d.confidence !== undefined && d.confidence !== null && <Row name={t('decision.confidence')}>{fullProbability(d.confidence)}</Row>}
        <Row name={t('f12:jev.points.recent.by')}>{t(`f12:jev.points.recent.source.${d.source}`)}</Row>
        {d.cause !== null && <Row name={t('decision.reason')}>{t(`f12:jev.points.recent.cause.${d.cause}`)}</Row>}
        {d.error !== null && (
          <Row name={t('decision.error')}>
            <ProviderError error={d.error} />
          </Row>
        )}
        <Row name={t('f12:jev.points.recent.model')}>{d.model === null ? NONE : <bdi>{visibleName(d.model)}</bdi>}</Row>
        <Row name={t('f12:jev.test.result.latency')}>{d.latencyMs === null ? NONE : t('f12:jev.test.result.ms', { ms: d.latencyMs })}</Row>
      </dl>
      {d.truncated && <p className="dc-note">{t('f12:jev.test.result.truncated')}</p>}
      {d.hasState === true && <SentState decisionId={d.id} />}
    </section>
  );
}
