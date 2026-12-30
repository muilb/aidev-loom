// Câu báo mọi mục còn thiếu để thẻ sang "Sẵn sàng" (F17 R5), dùng ở menu và khi thả thẻ.
import type { ReadyGap } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';

export function useGapsText(): (code: string, gaps?: readonly ReadyGap[]) => string {
  const { t, i18n } = useTranslation('f17');
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  return (code, gaps = []) => t('move.missing', { card: code, gaps: list.format(gaps.map((g) => t(`gap.${g}`))) });
}
