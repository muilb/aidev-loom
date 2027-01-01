// Chữ của một ghi nhớ trên màn. Ghi nhớ engine tự tạo lúc session thất bại chỉ có mã và số đếm (F15 R35): đổi thành câu ở đây.
import { redactSecrets, type MemoryNote } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleName } from '../visibleText.ts';

export const shown = (s: string): string => visibleName(redactSecrets(s));

export function useNoteText() {
  const { t } = useTranslation('f15');
  return (n: MemoryNote): { title: string; what: string } => {
    const { stop, content } = n;
    if (stop === null || n.edited) return { title: content.title, what: content.what };
    const why = t([`f03:failReason.${stop.reason}`, `notes.reason.${stop.reason}`], { defaultValue: stop.reason });
    const title = stop.stepId === null ? t('notes.stopped') : t('notes.stoppedAt', { step: stop.stepId });
    return { title: content.title || title, what: content.what || (stop.loops > 0 ? t('notes.stopWhyLoops', { why, count: stop.loops }) : t('notes.stopWhy', { why })) };
  };
}
