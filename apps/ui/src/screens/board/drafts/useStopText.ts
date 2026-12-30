// Vì sao lần tạo thẻ dừng, hay vì sao chưa chạy được (F17 R45; T-17-88). Dùng lại câu lỗi của bảng và của trạm khi nghĩa giống nhau.
import type { ApiError } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';

const OWN = ['limit_reached', 'drafts_sending', 'draft_same_title', 'other'] as const;
const STATION = ['station_version', 'not_joined', 'cert_changed', 'cert_not_confirmed', 'board_too_large'] as const;

/** `online`: giờ đã nối lại thì không nói là đang mất kết nối. `undefined`: app bị tắt giữa chừng nên không có lý do. */
export function useStopText(online: boolean): (reason: ApiError['reason']) => string {
  const { t } = useTranslation('f17');
  return (reason) => {
    if (reason === undefined) return t('draftSend.reason.closed');
    if (reason === 'station_offline') return online ? t('draftSend.reason.cut') : t('band.offline');
    const own = OWN.find((r) => r === reason);
    if (own) return t(`draftSend.reason.${own}`);
    const station = STATION.find((r) => r === reason);
    if (station) return t(`error.${station}`);
    return reason === 'project_not_linked' ? t('skipped.project_not_linked') : t('refused.other', { code: reason });
  };
}
