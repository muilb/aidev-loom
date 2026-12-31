// Nút đổ gợi ý vào kế hoạch (F17 R49, AC-17-61; T-17-90): kế hoạch đang soạn dở thì hỏi trước khi thay. Trạm chưa nhận gì.
import type { BoardSnapshot, Card, CheckedSuggestion } from '@aidev/contracts';
import { AlertDialog } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { useShell } from '../../../shell/context.tsx';
import { planRows } from '../plan/plan-model.ts';
import { halfSent } from '../plan/plan-send-model.ts';
import type { PlanState } from '../plan/usePlan.ts';
import { fillPlan, hasWork, isFilled } from './suggest-model.ts';

export interface FillPlanProps {
  projectId: string;
  board: BoardSnapshot;
  suggestion: CheckedSuggestion<Card>;
  state: PlanState;
}

export function FillPlan({ projectId, board, suggestion, state: { plan, send, locked, edit, exists } }: FillPlanProps) {
  const { t } = useTranslation('f17');
  const shell = useShell();
  const [asking, setAsking] = useState(false);
  const filled = exists && isFilled(plan, suggestion);
  const fill = () => (setAsking(false), edit((p) => fillPlan(p, suggestion)));
  const kept = new Set(suggestion.cards.map((c) => c.card.id));
  const left = plan.items.filter((i) => !kept.has(i.cardId)).length;
  const half = [...halfSent(planRows(plan.items, board.cards), send).keys()].filter((id) => !kept.has(id)).length;
  const openPlan = () => {
    shell.selectProject(projectId);
    shell.navigate('board', undefined, { kind: 'plan', id: projectId });
  };
  return (
    <div className="bd-suggest-foot">
      <p role="status">{filled ? t('suggest.filled') : locked && t('plan.sending')}</p>
      <div className="bd-actions">
        {!filled && (
          <button type="button" className="sh-btn sh-btn-primary" disabled={locked || suggestion.cards.length === 0} onClick={() => (exists && hasWork(plan) ? setAsking(true) : fill())}>
            {t('suggest.fill', { count: suggestion.cards.length })}
          </button>
        )}
        <button type="button" className="sh-btn" onClick={openPlan}>
          {t('plan.open')}
        </button>
      </div>
      <AlertDialog.Root open={asking} onOpenChange={setAsking}>
        <DialogFrame
          confirm
          danger
          title={t('suggest.replaceTitle')}
          description={[t('suggest.replaceText'), left > 0 && t('suggest.replaceLeft', { count: left }), half > 0 && t('restore.discard', { count: half })].filter(Boolean).join(' ')}
          cancel={t('cancelCard.keep')}
          submit={t('suggest.replaceSubmit')}
          blocked={locked}
          onSubmit={fill}
        />
      </AlertDialog.Root>
    </div>
  );
}
