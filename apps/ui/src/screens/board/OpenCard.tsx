// Khung bên phải của bảng (F17 §5; T-17-20): form thẻ mới, hoặc thẻ đang mở để xem hay sửa. Còn chữ chưa lưu thì mở lại ở form.
import type { ApiOutput, BoardCard, BoardSnapshot, Card, CardDraft } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { useDraftStore } from '../../shell/drafts.ts';
import { PrFeedbackLine } from '../pr-feedback/PrFeedbackLine.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';
import { CardActions } from './CardActions.tsx';
import { CardDetail } from './CardDetail.tsx';
import { CardFormView } from './CardFormView.tsx';
import { CardLog } from './CardLog.tsx';
import { CardPanel } from './CardPanel.tsx';
import { CardProgress } from './CardProgress.tsx';
import { cardDraftKey } from './useCardForm.ts';
import { useCardFeedback } from './useCardFeedback.ts';
import { NEW_CARD } from './useOpenCard.ts';

type Locals = ApiOutput<'board.get'>['local'];
interface PaneProps {
  projectId: string;
  board: BoardSnapshot;
  readOnly: boolean;
  onClose(): void;
  /** Thẻ mở từ màn Lập sprint. */
  plan?: { planned: boolean; startEditing: boolean; onSaved(before: Card, sent: CardDraft): void };
}

function ExistingCard({ projectId, row, local, board, readOnly, onClose, plan }: PaneProps & { row: BoardCard; local: Locals[number] | undefined }) {
  const { t } = useTranslation('f17');
  const draftKey = cardDraftKey(projectId, row.card.id);
  const drafts = useDraftStore();
  const [editing, setEditing] = useState(() => plan?.startEditing === true || drafts.count(draftKey) > 0);
  const { card } = row;
  const feedback = useCardFeedback(projectId)(card.prUrl);
  const code = `${board.project.key}-${card.number}`;
  return (
    <CardPanel key={String(editing)} title={`${code} ${visibleName(card.title)}`} badge={t(`column.${card.state}`)} onClose={onClose}>
      {card.state !== 'done' && card.state !== 'cancelled' && (
        <div>
          <button type="button" className="sh-btn" disabled={readOnly && !editing} onClick={() => setEditing(!editing)}>
            {t(editing ? 'form.view' : 'form.edit')}
          </button>
          <UnsavedMark prefix={draftKey} />
        </div>
      )}
      {editing ? (
        <CardFormView projectId={projectId} card={card} code={code} board={board} readOnly={readOnly} planned={plan?.planned === true} onSaved={(_, sent) => (setEditing(false), plan?.onSaved(card, sent))} />
      ) : (
        <>
          <CardActions projectId={projectId} row={row} code={code} local={local} hasOpenSprint={board.sprints.some((s) => s.state === 'open')} readOnly={readOnly} />
          <CardProgress row={row} board={board} local={local} />
          {card.state === 'review' && feedback && <PrFeedbackLine key={feedback.latestSessionId} session={{ id: feedback.latestSessionId, projectId }} />}
          <CardDetail card={card} code={code} board={board} />
          <CardLog projectId={projectId} cardId={card.id} board={board} readOnly={readOnly} />
        </>
      )}
    </CardPanel>
  );
}

/** `openId` là id thẻ hoặc `NEW_CARD`; thẻ không còn trên bảng thì không hiện gì. */
export function OpenCard({ openId, local, onOpen, ...pane }: PaneProps & { openId: string; local: Locals; onOpen(cardId: string): void }) {
  const { t } = useTranslation('f17');
  const { projectId, board, readOnly, onClose } = pane;
  if (openId === NEW_CARD) {
    return (
      <CardPanel title={t('form.newTitle')} onClose={onClose}>
        <CardFormView projectId={projectId} card={null} code={t('form.newCode')} board={board} readOnly={readOnly} onSaved={onOpen} />
      </CardPanel>
    );
  }
  const row = board.cards.find((c) => c.card.id === openId);
  return row ? <ExistingCard {...pane} row={row} local={local.find((l) => l.cardId === openId)} /> : null;
}
