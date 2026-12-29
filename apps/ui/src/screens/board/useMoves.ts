// Chuyển thẻ trên bảng (F17 R9): menu và kéo thả cùng dùng các hàm ở đây.
import type { ApiInput, BoardCard, BoardSnapshot } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { moveTargets, type Column, type MoveTarget } from './model.ts';
import { useGapsText } from './useGapsText.ts';
import { useMoveCard } from './useMoveCard.ts';

/** Các lần chuyển thẻ của bảng: gọi lệnh, câu báo kết quả, trả focus về thẻ vừa chuyển sang cột khác. */
export function useMoves(projectId: string, board: BoardSnapshot, me: string | null) {
  const { t } = useTranslation('f17');
  const gapsText = useGapsText();
  const mutation = useMoveCard(projectId);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [cancelling, setCancelling] = useState<BoardCard | null>(null);
  const [finishing, setFinishing] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ id: string; near: string | undefined } | null>(null);
  const code = (row: BoardCard) => `${board.project.key}-${row.card.number}`;
  const hasOpenSprint = board.sprints.some((s) => s.state === 'open');
  const targets = (row: BoardCard) => moveTargets(row.card, hasOpenSprint, me);

  // Thẻ sang cột khác là phần tử mới nên focus rơi về `body`; đưa về nút của thẻ. Thẻ đã huỷ hoặc bị bộ lọc ẩn thì về thẻ bên cạnh,
  // rồi thẻ đầu bảng, rồi nút "Thêm việc": luôn là chỗ thấy được (NFR-09).
  useEffect(() => {
    const to = refocus.current;
    if (to === null) return;
    refocus.current = null;
    if (document.activeElement !== document.body) return;
    const find = (card: string) => root.current?.querySelector<HTMLElement>(`${card} button`);
    (find(`[data-card="${to.id}"]`) ?? find(`[data-card="${to.near}"]`) ?? find('[data-card]') ?? document.querySelector<HTMLElement>('.bd-add'))?.focus();
  }, [board]);

  const neighbour = (row: BoardCard) => {
    const li = root.current?.querySelector(`[data-card="${row.card.id}"]`);
    return ((li?.nextElementSibling ?? li?.previousElementSibling) as HTMLElement | null | undefined)?.dataset.card;
  };
  /** Gọi lúc thẻ còn ở cột cũ. */
  const moved = (row: BoardCard, text: string, near = neighbour(row)) => {
    refocus.current = { id: row.card.id, near };
    setNotice({ text, error: false });
  };
  const send = (row: BoardCard, input: ApiInput<'board.card.move'>, done: string) => {
    if (mutation.isPending) return;
    setNotice(null);
    const near = neighbour(row);
    mutation.mutate(input, {
      onSuccess: () => moved(row, done, near),
      onError: (e) => {
        const { code: error, reason } = toApiError(e);
        setNotice({ text: reason === 'card_changed' ? t('move.changed') : t('move.failed', { code: reason ?? error }), error: true });
      },
    });
  };
  const base = ({ card }: BoardCard) => ({ projectId, cardId: card.id, expectedRev: card.rev });
  return {
    root, notice, cancelling, code, hasOpenSprint,
    /** Thẻ đang hỏi "Xác nhận xong", ở bản mới nhất; đã hết được phép thì thôi hỏi. */
    finishing: board.cards.find((c) => c.card.id === finishing && targets(c).some((m) => m.to === 'done')),
    closeFinish: () => setFinishing(null),
    finished: (row: BoardCard) => {
      setFinishing(null);
      moved(row, t('move.moved', { card: code(row), column: t('column.done') }));
    },
    closeCancel: () => setCancelling(null),
    confirmCancel: (row: BoardCard) => {
      setCancelling(null);
      send(row, { ...base(row), to: 'cancelled', confirmed: true }, t('move.cancelledDone', { card: code(row) }));
    },
    reorder: (row: BoardCard, afterId: string | null) => send(row, { projectId, cardId: row.card.id, afterId }, t('move.reordered', { card: code(row) })),
    moveTo: (row: BoardCard, to: MoveTarget) => {
      setNotice(null);
      if (to === 'cancelled') setCancelling(row);
      else if (to === 'done') setFinishing(row.card.id);
      else send(row, { ...base(row), to }, t('move.moved', { card: code(row), column: t(`column.${to}`) }));
    },
    canMove: (row: BoardCard, column: Column) => targets(row).find((m) => m.to === column && m.result.ok)?.to,
    /** Thả vào cột không chuyển sang được: nói lý do, không gọi lệnh. */
    refuse: (row: BoardCard, column: Column) => {
      const found = targets(row).find((m) => m.to === column);
      const text = found && !found.result.ok ? gapsText(code(row), found.result.gaps) : t('move.notHere', { card: code(row), column: t(`column.${column}`) });
      const own = column === 'done' && row.card.state === 'review' && me !== null && row.card.assigneeId === me;
      setNotice({ text: own ? `${text} ${t('action.waitsForOther')}` : text, error: true });
    },
  };
}
