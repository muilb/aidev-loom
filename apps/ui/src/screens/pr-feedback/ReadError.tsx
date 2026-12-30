// Lần đọc PR gần nhất không được: lý do và giờ của bản đang hiện (F10 R12, AC-10-37).
import type { PrFeedbackView } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { dateTimeFormat } from '../../i18n/day.ts';

export function ReadError({ view: { error, readAt } }: { view: PrFeedbackView }) {
  const { t, i18n } = useTranslation('f10');
  if (error === null) return null;
  return (
    <span className="sh-warn-line">
      {t(`reason.${error}`)} {readAt === null ? t('line.neverRead') : t('line.readAt', { at: dateTimeFormat(i18n.language).format(readAt) })}
    </span>
  );
}
