// Bỏ ra khỏi kế hoạch thẻ đã có người và cỡ mới mà chưa sang "Sẵn sàng" (F17 R41, AC-17-52; T-17-80): hỏi có trả lại như cũ không.
import type { BoardSnapshot } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogFrame } from '../../../components/DialogFrame.tsx';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { refreshBoard } from '../useBoard.ts';
import type { HalfSent } from './plan-send-model.ts';
import { useHolderText } from './useHolderText.ts';
import { useSendReason } from './useSendReason.ts';

export interface RemoveSentDialogProps {
  projectId: string;
  /** Mọi thẻ sẽ bỏ ra. */
  count: number;
  /** Trong đó, các thẻ đã có người và cỡ mới. */
  cards: readonly HalfSent[];
  codeOf(cardId: string): string;
  members: BoardSnapshot['members'];
  offline: boolean;
  onRemove(): void;
  onClose(): void;
  onReturnFocus(): void;
}

/** Ghi lại người và cỡ cũ lên từng thẻ. Trả mã lỗi của thẻ đầu tiên không ghi được. */
function useRestore(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  return async (cards: readonly HalfSent[]): Promise<string | null> => {
    try {
      for (const { card, before } of cards) {
        const { title, request, criteria, mode, workflow } = card;
        await engine.call('board.card.save', { projectId, cardId: card.id, expectedRev: card.rev, draft: { title, request, criteria, mode, workflow, ...before } });
      }
      return null;
    } catch (e) {
      const { reason, code } = toApiError(e);
      return reason ?? code;
    } finally {
      await refreshBoard(qc, projectId);
    }
  };
}

export function RemoveSentDialog({ projectId, count, cards, codeOf, members, offline, onRemove, onClose, onReturnFocus }: RemoveSentDialogProps) {
  const { t } = useTranslation('f17');
  const name = useId();
  const holderText = useHolderText(members);
  const reasonText = useSendReason();
  const restore = useRestore(projectId);
  const [back, setBack] = useState(true);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const busy = useRef(false);
  const submit = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    const reason = back ? await restore(cards) : null;
    busy.current = false;
    setPending(false);
    setFailed(reason);
    if (reason === null) onRemove();
  };
  const option = (value: boolean, label: string) => (
    <label>
      <input type="radio" name={name} checked={back === value} disabled={pending} onChange={() => (setFailed(null), setBack(value))} /> {label}
    </label>
  );
  const reason = failed ?? (offline && back ? 'station_offline' : null);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogFrame
        title={t('restore.title', { count })}
        description={t('restore.text')}
        cancel={t('sprint.cancel')}
        submit={t('restore.submit')}
        blocked={pending || (offline && back)}
        locked={pending}
        error={reason === null ? undefined : reasonText(reason)}
        onSubmit={() => void submit()}
        onReturnFocus={onReturnFocus}
      >
        <ul className="bd-plan-restore">
          {cards.map(({ card, before }) => (
            <li key={card.id}>{t('restore.card', { card: codeOf(card.id), now: holderText(card), before: holderText(before) })}</li>
          ))}
        </ul>
        <fieldset className="bd-plan-into">
          <legend className="visually-hidden">{t('restore.choose')}</legend>
          {option(true, t('restore.back'))}
          {option(false, t('restore.keep'))}
        </fieldset>
      </DialogFrame>
    </Dialog.Root>
  );
}
