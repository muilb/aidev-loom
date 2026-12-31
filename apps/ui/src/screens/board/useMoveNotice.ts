// Câu báo kết quả lần chuyển thẻ gần nhất trên bảng (F17 R9).
import type { ReadyGap } from '@aidev/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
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

/** Câu báo của lệnh xong sau khi người dùng đã rời bảng, theo project; quay lại thì hiện một lần. */
const missed = new WeakMap<QueryClient, Map<string, Notice>>();

/** Câu báo ở tiếng đang dùng, và hàm đặt. Đổi `sprintId` thì bỏ câu báo cũ. Mỗi project một lần dựng màn, nên `projectId` không đổi. */
export function useMoveNotice(projectId: string, sprintId: string | null) {
  const text = useNoticeText();
  const qc = useQueryClient();
  const here = useRef(true);
  const [notice, show] = useState<Notice | null>(() => missed.get(qc)?.get(projectId) ?? null);
  const setNotice = useCallback((next: Notice) => {
    // Thẻ trước trong hàng vừa báo lỗi thì câu lỗi phải còn đó.
    if (here.current) return show((old) => (isDone(next) && old !== null && !isDone(old) ? old : next));
    // Việc đã xong thì nhìn bảng là biết; chỉ giữ câu báo lỗi.
    if (!isDone(next)) missed.set(qc, (missed.get(qc) ?? new Map<string, Notice>()).set(projectId, next));
  }, [qc, projectId]);
  const clearNotice = useCallback(() => show(null), []);
  useEffect(() => {
    here.current = true;
    missed.get(qc)?.delete(projectId);
    return () => void (here.current = false);
  }, [qc, projectId]);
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
