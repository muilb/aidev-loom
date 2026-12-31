// Bản mới của một thẻ vừa đổi trên bảng (F17 R38, AC-17-47; T-17-80): đọc rồi mới xác nhận. Xác nhận đúng bản đang hiện, nên thẻ đổi thêm lần
// nữa trong lúc đọc thì vẫn là "vừa đổi".
import type { BoardSnapshot, Card, PlanItem } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { visibleCode } from '../../sessions/common/visibleText.ts';
import { contentChanges, type ContentField } from './plan-send-model.ts';
import { useHolderText } from './useHolderText.ts';

export interface ChangedCardDialogProps {
  code: string;
  card: Card;
  /** Bản người lập đã xem; vắng = app không còn giữ, ví dụ vừa mở lại màn. */
  seen: Card | undefined;
  item: PlanItem;
  members: BoardSnapshot['members'];
  onConfirm(): void;
  onClose(): void;
  onReturnFocus(): void;
}

function useFieldText() {
  const { t } = useTranslation('f17');
  return (card: Card, field: ContentField): string => {
    if (field === 'mode') return t(`mode.${card.mode}`);
    const text = field === 'criteria' ? card.criteria.map((c) => `- ${c}`).join('\n') : card[field];
    return visibleCode(text.trim()) || t('detail.none');
  };
}

export function ChangedCardDialog({ code, card, seen, item, members, onConfirm, onClose, onReturnFocus }: ChangedCardDialogProps) {
  const { t } = useTranslation('f17');
  const holderText = useHolderText(members);
  const text = useFieldText();
  const changes = seen ? contentChanges(seen, card) : [];
  const fields: ContentField[] = ['title', 'request', 'criteria', 'mode', ...(card.mode === 'agent' ? (['workflow'] as const) : [])];
  const mine = holderText(item);
  const board = holderText(card);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame
        title={t('changed.title', { card: code })}
        description={t(!seen ? 'changed.noOld' : changes.length > 0 ? 'changed.text' : 'changed.sameContent')}
        cancel={t('sprint.cancel')}
        submit={t('changed.confirm')}
        onSubmit={onConfirm}
        onReturnFocus={onReturnFocus}
      >
        <dl className="bd-plan-changed">
          {fields.map((field) => {
            const old = seen && changes.includes(field) ? seen : null;
            return (
              <div key={field}>
                <dt>
                  {t(`field.${field}`)} {old && <strong className="sh-warn-line">{t('changed.mark')}</strong>}
                </dt>
                <dd className="bd-text">{text(card, field)}</dd>
                {old && (
                  <dd className="sh-hint">
                    {t('changed.before')}
                    <div className="bd-text">{text(old, field)}</div>
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
        {board !== mine && <p className="sh-hint">{t('changed.holder', { board, plan: mine })}</p>}
      </DialogFrame>
    </Dialog.Root>
  );
}
