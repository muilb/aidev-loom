// Dòng "lượt agent gặp lỗi" trong transcript và khung chat. Hết hạn mức, giới hạn tốc độ: báo bằng câu, không hiện mã (F04 R9b; T-04-41).
import type { AgentErrorCode } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { dateTimeFormat } from '../../../i18n/day.ts';

export function ErrorRow({ code, availableAt }: { code: AgentErrorCode; availableAt?: number | undefined }) {
  const { t, i18n } = useTranslation('f03');
  // Có cả ngày: hạn mức theo tuần mở lại vào ngày khác.
  const at = () => (availableAt === undefined ? '' : dateTimeFormat(i18n.language).format(availableAt));
  const text = () => {
    if (code === 'quota') return availableAt === undefined ? t('transcript.quota') : t('transcript.quotaUntil', { at: at() });
    return code === 'rate_limited' ? t('transcript.rateLimited') : t('transcript.error', { code });
  };
  return <p className="tr-error">{text()}</p>;
}
