// Xác nhận xong (F17 R21; T-17-23): hiện lại link PR và điều kiện xong để người review đối chiếu ngay trước khi bấm.
import type { Card } from '@aidev/contracts';
import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../components/DialogFrame.tsx';
import { visibleName } from '../sessions/common/visibleText.ts';

export interface DoneDialogProps {
  card: Card;
  code: string;
  pending: boolean;
  error: string | undefined;
  onSubmit(): void;
  onClose(): void;
}

export function DoneDialog({ card, code, pending, error, onSubmit, onClose }: DoneDialogProps) {
  const { t } = useTranslation('f17');
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogFrame title={t('action.doneTitle', { card: code })} description={t('action.doneHint')} cancel={t('action.cancel')} submit={t('action.done')} blocked={pending} error={error} onSubmit={onSubmit}>
        <ul className="bd-criteria">
          {card.criteria.map((c, i) => <li key={i}>{visibleName(c)}</li>)}
        </ul>
        {card.prUrl !== null && (
          <a href={card.prUrl} target="_blank" rel="noopener noreferrer">{visibleName(card.prUrl)}</a>
        )}
      </DialogFrame>
    </Dialog.Root>
  );
}
