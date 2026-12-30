// Vì sao lần đưa đi dừng, hay vì sao trạm chưa nhận một thẻ (F17 R40, R41; T-17-80). Dùng lại câu lỗi của bảng và của trạm.
import type { ApiError } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';

const REFUSED = ['card_changed', 'card_claimed', 'transition_not_allowed', 'station_offline', 'sprint_cards', 'not_implemented'] as const;
const STATION = ['station_version', 'not_joined', 'cert_changed', 'cert_not_confirmed'] as const;
const PLAN = ['plan_changed', 'plan_not_ready', 'plan_sending', 'sprint_already_open', 'other'] as const;
const find = <T extends string>(all: readonly T[], reason: string) => all.find((r) => r === reason);

/** `undefined`: app bị tắt giữa lúc đưa nên không có lý do. */
export function useSendReason(): (reason: ApiError['reason']) => string {
  const { t } = useTranslation('f17');
  return (reason) => {
    if (reason === undefined) return t('send.reason.closed');
    const [refused, station, plan] = [find(REFUSED, reason), find(STATION, reason), find(PLAN, reason)];
    if (refused) return t(`refused.${refused}`);
    if (station) return t(`error.${station}`);
    if (plan) return t(`send.reason.${plan}`);
    return reason === 'project_not_linked' ? t('skipped.project_not_linked') : t('refused.other', { code: reason });
  };
}
