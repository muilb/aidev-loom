// Dòng "lượt agent gặp lỗi" trong transcript và khung chat. Hết hạn mức, giới hạn tốc độ: báo bằng câu, không hiện mã (F04 R9b; T-04-41).
import type { AgentErrorCode } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { intlLocale, isLanguage } from '../../../i18n/i18n.ts';

export function ErrorRow({ code, availableAt }: { code: AgentErrorCode; availableAt?: number | undefined }) {
  const { t, i18n } = useTranslation('f03');
  // Có cả ngày: hạn mức theo tuần mở lại vào ngày khác.
  const at = () => new Intl.DateTimeFormat(intlLocale(isLanguage(i18n.language) ? i18n.language : 'vi'), { dateStyle: 'short', timeStyle: 'short' }).format(availableAt);
  const text = () => {
    if (code === 'quota') return availableAt === undefined ? t('transcript.quota') : t('transcript.quotaUntil', { at: at() });
    return code === 'rate_limited' ? t('transcript.rateLimited') : t('transcript.error', { code });
  };
  return <p className="tr-error">{text()}</p>;
}
