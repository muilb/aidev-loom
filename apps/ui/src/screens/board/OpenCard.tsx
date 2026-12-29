// Thẻ đang mở ở khung bên phải (F17 §5; T-17-20): xem, hoặc sửa. Còn chữ chưa lưu thì mở lại ở form.
import type { ApiOutput, BoardCard, BoardSnapshot } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { useDraftStore } from '../../shell/drafts.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { CardActions } from './CardActions.tsx';
import { CardDetail } from './CardDetail.tsx';
import { CardFormView } from './CardFormView.tsx';
import { CardLog } from './CardLog.tsx';
import { CardPanel } from './CardPanel.tsx';
import { CardProgress } from './CardProgress.tsx';
import { cardDraftKey } from './useCardForm.ts';

export interface OpenCardProps {
  projectId: string;
  row: BoardCard;
  local: ApiOutput<'board.get'>['local'][number] | undefined;
  board: BoardSnapshot;
  readOnly: boolean;
  onClose(): void;
}

export function OpenCard({ projectId, row, local, board, readOnly, onClose }: OpenCardProps) {
  const { t } = useTranslation('f17');
  const draftKey = cardDraftKey(projectId, row.card.id);
  const drafts = useDraftStore();
  const [editing, setEditing] = useState(() => drafts.count(draftKey) > 0);
  const { card } = row;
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
        <CardFormView projectId={projectId} card={card} code={code} board={board} readOnly={readOnly} onSaved={() => setEditing(false)} />
      ) : (
        <>
          <CardActions projectId={projectId} row={row} code={code} local={local} hasOpenSprint={board.sprints.some((s) => s.state === 'open')} readOnly={readOnly} />
          <CardProgress row={row} board={board} local={local} />
          <CardDetail card={card} code={code} board={board} />
          <CardLog projectId={projectId} cardId={card.id} board={board} readOnly={readOnly} />
        </>
      )}
    </CardPanel>
  );
}
