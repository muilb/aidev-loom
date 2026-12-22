// Thẻ approval đã quyết định hiện lại trong tab Sự kiện (F09 R8, F03 R7, T-03-20): hàng `approval_decided` bung ra thì
// đọc `approval.get` và vẽ đúng thẻ của "Cần bạn" ở dạng chỉ đọc — không nút quyết định, không form, không phím tắt,
// không hộp Bỏ qua finding (components/approval). Approval đã quyết không đổi nữa → không đọc lại khi đã có.
import { DECISION_INPUT_FIELD, type ApprovalView } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApprovalCard } from '../../../components/approval/ApprovalCard.tsx';
import type { OpenTarget } from '../../../components/approval/blocks.tsx';
import { DecisionCard } from '../../../components/approval/DecisionCard.tsx';
import { InputCard } from '../../../components/approval/InputCard.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../common/visibleText.ts';
import { submittedValues } from './model.ts';

function Card({ view, onOpen }: { view: ApprovalView; onOpen: OpenTarget | undefined }) {
  const { t } = useTranslation('f03');
  const { approval, payload, decision } = view;
  const closed = <p className="ev-card-note">{t(`needYou.closed.${view.state === 'pending' ? 'decided' : view.state}`, { title: visibleName(approval.title) })}</p>;
  if (view.state !== 'decided' || decision === null) return closed;
  if (decision.decision === 'submit') {
    const values = submittedValues(decision.comment);
    if (values === null) return closed;
    if (payload.kind === 'input') return <InputCard approval={approval} payload={payload} submitted={values} />;
    const choice = values[DECISION_INPUT_FIELD];
    if (payload.kind === 'decision' && typeof choice === 'string') return <DecisionCard approval={approval} payload={payload} submitted={choice} />;
    return closed;
  }
  if (payload.kind === 'plan' || payload.kind === 'changes' || payload.kind === 'policy_override') {
    return <ApprovalCard approval={approval} payload={payload} onOpen={onOpen} decided={{ decision: decision.decision, comment: decision.comment }} />;
  }
  // Đề xuất memory có thẻ ở Phase 3 (T-09-11).
  return closed;
}

export function DecidedApproval({ approvalId, onOpen }: { approvalId: string; onOpen?: OpenTarget | undefined }) {
  const { t } = useTranslation('f03');
  const engine = useEngine();
  const q = useQuery({ queryKey: ['approval.get', { approvalId }], queryFn: () => engine.call('approval.get', { approvalId }), staleTime: Infinity });
  if (q.error) {
    const code = toApiError(q.error).code;
    return code === 'not_found' ? (
      <p className="ev-card-note">{t('events.cardMissing')}</p>
    ) : (
      <p className="ev-error" role="alert">
        {t('events.cardFailed', { code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('needYou.retry')}
        </button>
      </p>
    );
  }
  if (!q.data) return <p role="status">{t('common:status.loading')}</p>;
  return (
    <div className="ev-card">
      <Card view={q.data} onOpen={onOpen} />
    </div>
  );
}
