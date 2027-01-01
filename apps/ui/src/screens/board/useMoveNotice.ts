// Câu báo kết quả lần chuyển thẻ gần nhất trên bảng (F17 R9).
import type { ReadyGap } from '@aidev/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Column } from './model.ts';
import { useGapsText } from './useGapsText.ts';

/** Kết quả lần chuyển gần nhất. Giữ dữ kiện chứ không giữ câu chữ, để đổi tiếng là câu báo đổi theo. */
export type Notice =
  | { kind: 'moved'; card: string; column: Column }
  | { kind: 'cancelledDone' | 'reordered' | 'changed'; card: string }
  | { kind: 'failed'; card: string; code: string }
  | { kind: 'refused'; card: string; column: Column; gaps: readonly ReadyGap[] | null; own: boolean };
const isDone = (n: Notice) => n.kind === 'moved' || n.kind === 'cancelledDone' || n.kind === 'reordered';
/** Câu báo đã làm xong tự mất sau chừng này; câu báo lỗi thì ở lại tới thao tác sau. */
const DONE_MS = 10_000;

function useNoticeText() {
  const { t } = useTranslation('f17');
  const gapsText = useGapsText();
  return (n: Notice): string => {
    switch (n.kind) {
      case 'moved':
        return t('move.moved', { card: n.card, column: t(`column.${n.column}`) });
      case 'failed':
        return t('move.failed', { card: n.card, code: n.code });
      case 'refused': {
        const text = n.gaps ? gapsText(n.card, n.gaps) : t('move.notHere', { card: n.card, column: t(`column.${n.column}`) });
        return n.own ? `${text} ${t('action.waitsForOther')}` : text;
      }
      default:
        return t(`move.${n.kind}`, { card: n.card });
    }
  };
}

/** `show`: hàm đặt của bảng đang mở. `missed`: câu lỗi của lệnh hỏng lúc không mở bảng, quay lại thì hiện một lần. */
interface BoardNotice {
  show?: (next: Notice) => void;
  missed?: Notice;
}
const boards = new WeakMap<QueryClient, Map<string, BoardNotice>>();
function boardNotice(qc: QueryClient, projectId: string): BoardNotice {
  const all = boards.get(qc) ?? new Map<string, BoardNotice>();
  const entry = all.get(projectId) ?? {};
  boards.set(qc, all.set(projectId, entry));
  return entry;
}

/** Câu báo ở tiếng đang dùng, và hàm đặt. Đổi `sprintId` thì bỏ câu báo cũ. Mỗi project một lần dựng màn, nên `projectId` không đổi. */
export function useMoveNotice(projectId: string, sprintId: string | null) {
  const text = useNoticeText();
  const qc = useQueryClient();
  const board = useMemo(() => boardNotice(qc, projectId), [qc, projectId]);
  const [notice, show] = useState<Notice | null>(() => board.missed ?? null);
  // Lệnh gửi từ lần mở bảng trước báo vào bảng đang mở, không phải bảng đã đóng.
  const setNotice = useCallback((next: Notice) => {
    if (board.show) board.show(next);
    // Việc đã xong thì nhìn bảng là biết; chỉ giữ câu báo lỗi.
    else if (!isDone(next)) board.missed = next;
  }, [board]);
  const clearNotice = useCallback(() => show(null), []);
  useEffect(() => {
    // Thẻ trước trong hàng vừa báo lỗi thì câu lỗi phải còn đó.
    const mine = (next: Notice) => show((old) => (isDone(next) && old !== null && !isDone(old) ? old : next));
    board.show = mine;
    delete board.missed;
    return () => {
      if (board.show === mine) delete board.show;
    };
  }, [board]);
  const [sprint, setSprint] = useState(sprintId);
  if (sprint !== sprintId) {
    setSprint(sprintId);
    show(null);
  }
  useEffect(() => {
    if (notice === null || !isDone(notice)) return;
    const timer = setTimeout(clearNotice, DONE_MS);
    return () => clearTimeout(timer);
  }, [notice, clearNotice]);
  return [notice && { text: text(notice), error: !isDone(notice) }, setNotice, clearNotice] as const;
}
