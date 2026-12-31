// Câu báo kết quả lần chuyển thẻ gần nhất trên bảng (F17 R9).
import type { ReadyGap } from '@aidev/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Column } from './model.ts';
import { useGapsText } from './useGapsText.ts';

/** Kết quả lần chuyển gần nhất. Giữ dữ kiện chứ không giữ câu chữ, để đổi tiếng là câu báo đổi theo. */
export type Notice =
  | { kind: 'moved'; card: string; column: Column }
  | { kind: 'cancelledDone' | 'reordered'; card: string }
  | { kind: 'changed' }
  | { kind: 'failed'; code: string }
  | { kind: 'refused'; card: string; column: Column; gaps: readonly ReadyGap[] | null; own: boolean };
export const isDone = (n: Notice) => n.kind === 'moved' || n.kind === 'cancelledDone' || n.kind === 'reordered';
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
        return t('move.failed', { code: n.code });
      case 'refused': {
        const text = n.gaps ? gapsText(n.card, n.gaps) : t('move.notHere', { card: n.card, column: t(`column.${n.column}`) });
        return n.own ? `${text} ${t('action.waitsForOther')}` : text;
      }
      case 'changed':
        return t('move.changed');
      default:
        return t(`move.${n.kind}`, { card: n.card });
    }
  };
}

/** Câu báo ở tiếng đang dùng, và hàm đặt. Đổi `sprintId` thì bỏ câu báo cũ. */
export function useMoveNotice(sprintId: string | null) {
  const text = useNoticeText();
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => void setNotice(null), [sprintId]);
  useEffect(() => {
    if (notice === null || !isDone(notice)) return;
    const timer = setTimeout(() => setNotice(null), DONE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return [notice && { text: text(notice), error: !isDone(notice) }, setNotice] as const;
}
