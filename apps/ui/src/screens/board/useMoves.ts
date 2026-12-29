// Chuyển thẻ trên bảng (F17 R9).
import type { ApiInput, BoardCard, BoardSnapshot } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import type { MoveTarget } from './model.ts';
import { useMoveCard } from './useMoveCard.ts';

/** Các lần chuyển thẻ của bảng: gọi lệnh, câu báo kết quả, trả focus về thẻ vừa chuyển sang cột khác. */
export function useMoves(projectId: string, board: BoardSnapshot) {
  const { t } = useTranslation('f17');
  const mutation = useMoveCard(projectId);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [cancelling, setCancelling] = useState<BoardCard | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  const code = (row: BoardCard) => `${board.project.key}-${row.card.number}`;
  const hasOpenSprint = board.sprints.some((s) => s.state === 'open');

  // Thẻ sang cột khác là phần tử mới nên focus rơi về `body`; đưa về nút của thẻ, thẻ đã huỷ thì về bảng (NFR-09).
  useEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    refocus.current = null;
    if (document.activeElement !== document.body) return;
    (root.current?.querySelector<HTMLElement>(`[data-card="${id}"] button`) ?? root.current)?.focus();
  }, [board]);

  const send = (row: BoardCard, input: ApiInput<'board.card.move'>, done: string) => {
    if (mutation.isPending) return;
    setNotice(null);
    mutation.mutate(input, {
      onSuccess: () => {
        refocus.current = row.card.id;
        setNotice({ text: done, error: false });
      },
      onError: (e) => {
        const { code: error, reason } = toApiError(e);
        setNotice({ text: reason === 'card_changed' ? t('move.changed') : t('move.failed', { code: reason ?? error }), error: true });
      },
    });
  };
  const base = ({ card }: BoardCard) => ({ projectId, cardId: card.id, expectedRev: card.rev });
  return {
    root, notice, cancelling, code, hasOpenSprint,
    closeCancel: () => setCancelling(null),
    confirmCancel: (row: BoardCard) => {
      setCancelling(null);
      send(row, { ...base(row), to: 'cancelled', confirmed: true }, t('move.cancelledDone', { card: code(row) }));
    },
    moveTo: (row: BoardCard, to: MoveTarget) => {
      if (to === 'cancelled') setCancelling(row);
      else send(row, { ...base(row), to }, t('move.done', { card: code(row), column: t(`column.${to}`) }));
    },
  };
}
