// Nơi hiện thẻ quyết định (F03 R11): dưới dải bước khi chọn bước `decide`, và trong hàng `decision_*` của tab Sự kiện.
import type { DecisionListItem, Id } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { DecisionRecordCard } from './DecisionRecordCard.tsx';
import type { DecisionRef } from './model.ts';
import { useDecision, useStepDecisions } from './useDecisions.ts';

interface Loaded {
  error: unknown;
  refetch(): unknown;
}

function Records({ q, items, empty }: { q: Loaded; items: readonly DecisionListItem[] | undefined; empty: string }) {
  const { t } = useTranslation('f03');
  if (q.error) {
    return (
      <p className="dc-error" role="alert">
        {t('decision.loadFailed', { code: toApiError(q.error).code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('needYou.retry')}
        </button>
      </p>
    );
  }
  if (items === undefined) return <p role="status">{t('common:status.loading')}</p>;
  if (items.length === 0) return <p className="dc-note">{empty}</p>;
  return items.map((d) => <DecisionRecordCard key={d.id} record={d} />);
}

/** Mọi bản ghi của step run đang chọn: hỏi người thì có cả lần Jev không quyết được lẫn câu trả lời của người. */
export function StepDecisions({ id, sessionId, stepId, stepRunId }: { id: string; sessionId: Id; stepId: string; stepRunId: Id }) {
  const { t } = useTranslation('f03');
  const q = useStepDecisions(sessionId, stepId, stepRunId);
  return (
    // Vùng cuộn được khi màn thấp → vào được bằng bàn phím.
    <section id={id} className="dc-step" tabIndex={0} aria-label={t('decision.stepLabel', { step: stepId })}>
      <Records q={q} items={q.data} empty={t('decision.empty')} />
    </section>
  );
}

export function EventDecision({ decision }: { decision: DecisionRef }) {
  const { t } = useTranslation('f03');
  const q = useDecision(decision);
  return <Records q={q} items={q.data === undefined ? undefined : q.data === null ? [] : [q.data]} empty={t('decision.missing')} />;
}
