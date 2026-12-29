// Lý do thẻ bị chặn (F17 R20). Engine gửi mã (T-17-30) để mỗi máy hiện theo ngôn ngữ của mình; chữ khác thì hiện nguyên.
import { SESSION_FAIL_REASONS } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../sessions/common/visibleText.ts';

export function useBlockedText(): (reason: string) => string {
  const { t } = useTranslation('f17');
  return (reason) => {
    const known = SESSION_FAIL_REASONS.find((r) => r === reason);
    if (known) return t(`f03:failReason.${known}`);
    return reason === 'cancelled' || reason === 'report_invalid' ? t(`card.blockedBy.${reason}`) : visibleCode(reason);
  };
}
