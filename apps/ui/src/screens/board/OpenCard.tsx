// Thẻ đang mở ở khung bên phải (F17 §5; T-17-20): xem, hoặc sửa. Còn chữ chưa lưu thì mở lại ở form.
import type { BoardCard, BoardSnapshot } from '@aidev/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedMark } from '../../components/UnsavedMark.tsx';
import { useDraftStore } from '../../shell/drafts.ts';
import { visibleName } from '../sessions/common/visibleText.ts';
import { CardDetail } from './CardDetail.tsx';
import { CardFormView } from './CardFormView.tsx';
import { CardPanel } from './CardPanel.tsx';
import { cardDraftKey } from './useCardForm.ts';

export interface OpenCardProps {
  projectId: string;
  row: BoardCard;
  board: BoardSnapshot;
  readOnly: boolean;
  onClose(): void;
}

export function OpenCard({ projectId, row, board, readOnly, onClose }: OpenCardProps) {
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
        <CardDetail row={row} code={code} board={board} />
      )}
    </CardPanel>
  );
}
