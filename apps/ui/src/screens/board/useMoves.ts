// Chuyển thẻ trên bảng (F17 R9): menu và kéo thả cùng dùng các hàm ở đây.
import type { BoardCard, BoardSnapshot } from '@aidev/contracts';
import { useEffect, useRef, useState } from 'react';
import { toApiError } from '../../engine/transport.ts';
import { aboveIn, moveTargets, type Column, type MoveTarget } from './model.ts';
import { useMoveCard } from './useMoveCard.ts';
import { isDone, useMoveNotice, type Notice } from './useMoveNotice.ts';

/** Các lần chuyển thẻ của bảng: gọi lệnh, câu báo kết quả, trả focus về thẻ vừa chuyển sang cột khác. Đổi `sprintId` thì bỏ câu báo cũ. */
export function useMoves(projectId: string, board: BoardSnapshot, me: string | null, sprintId: string | null) {
  const { saving, send: call } = useMoveCard(projectId);
  const [notice, setNotice] = useMoveNotice(sprintId);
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
  const moved = (row: BoardCard, done: Notice, near = neighbour(row)) => {
    refocus.current = { id: row.card.id, near };
    // Thẻ trước trong hàng vừa báo lỗi thì câu lỗi phải còn đó.
    setNotice((old) => (old === null || isDone(old) ? done : old));
  };
  const send = (row: BoardCard, input: Parameters<typeof call>[0], done: Notice) => {
    const near = neighbour(row);
    const sent = call(input);
    if (!sent) return;
    setNotice(null);
    sent.then(
      () => moved(row, done, near),
      (e: unknown) => {
        const { code: error, reason } = toApiError(e);
        setNotice(reason === 'card_changed' ? { kind: 'changed', card: code(row) } : { kind: 'failed', card: code(row), code: reason ?? error });
      },
    );
  };
  const base = ({ card }: BoardCard) => ({ projectId, cardId: card.id, expectedRev: card.rev });
  return {
    root, cancelling, code, hasOpenSprint, saving,
    notice,
    /** Người dùng làm việc khác: câu báo của lần trước hết ý nghĩa. */
    clearNotice: () => setNotice(null),
    /** Thẻ đang hỏi "Xác nhận xong", ở bản mới nhất; đã hết được phép thì thôi hỏi. */
    finishing: board.cards.find((c) => c.card.id === finishing && targets(c).some((m) => m.to === 'done')),
    closeFinish: () => setFinishing(null),
    finished: (row: BoardCard) => {
      setFinishing(null);
      moved(row, { kind: 'moved', card: code(row), column: 'done' });
    },
    closeCancel: () => setCancelling(null),
    confirmCancel: (row: BoardCard) => {
      setCancelling(null);
      send(row, { ...base(row), to: 'cancelled', confirmed: true }, { kind: 'cancelledDone', card: code(row) });
    },
    reorder: (row: BoardCard, afterId: string | null) =>
      send(row, { projectId, cardId: row.card.id, column: row.card.state, above: aboveIn(board.cards, row.card, afterId) }, { kind: 'reordered', card: code(row) }),
    moveTo: (row: BoardCard, to: MoveTarget) => {
      setNotice(null);
      if (to === 'cancelled') setCancelling(row);
      else if (to === 'done') setFinishing(row.card.id);
      else send(row, { ...base(row), to }, { kind: 'moved', card: code(row), column: to });
    },
    canMove: (row: BoardCard, column: Column) => targets(row).find((m) => m.to === column && m.result.ok)?.to,
    /** Thả vào cột không chuyển sang được: nói lý do, không gọi lệnh. */
    refuse: (row: BoardCard, column: Column) => {
      const found = targets(row).find((m) => m.to === column);
      const own = column === 'done' && row.card.state === 'review' && me !== null && row.card.assigneeId === me;
      setNotice({ kind: 'refused', card: code(row), column, gaps: found && !found.result.ok ? (found.result.gaps ?? []) : null, own });
    },
  };
}
