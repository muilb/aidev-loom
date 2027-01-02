// Vì sao trạm không nhận một việc về ghi nhớ hay bài học (F17 R50–R52), dùng chung cho "Ghi nhớ" và "Đóng sprint".
import { STATION_NOTE_LIMITS as MAX, type BoardSnapshot } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { visibleName } from '../../sessions/common/visibleText.ts';

const NOTE = ['note_changed', 'already_decided', 'limit_reached', 'too_old', 'station_not_found', 'station_reply', 'pr_exists'] as const;
const LINK = ['station_offline', 'station_version', 'not_joined'] as const;

/** undefined = không phải lỗi trạm từ chối, nơi gọi tự nói. `making`: người dùng đang bấm tạo PR chứ không sửa. */
export function useRefusalText({ members }: BoardSnapshot) {
  const { t } = useTranslation('f17');
  /** Máy đang tạo PR, kèm tên người; máy đã rời nhóm thì không có tên. */
  const deviceOf = (id: unknown): string => {
    for (const m of members) {
      const device = m.devices.find((d) => d.id === id);
      if (device) return t('notes.refusal.device', { device: visibleName(device.name), member: visibleName(m.name) });
    }
    return t('notes.refusal.someDevice');
  };
  return (err: unknown, making = false): string | undefined => {
    const { reason, details } = toApiError(err);
    if (reason === 'pr_taken' && details?.['prUrl'] === undefined) return t(making ? 'notes.refusal.making' : 'notes.refusal.pr_taken', { who: deviceOf(details?.['deviceId']) });
    if (reason === 'station_old') return t('notes.stationOld');
    const link = LINK.find((r) => r === reason);
    if (link) return t(`error.${link}`);
    const note = reason === 'pr_taken' ? 'pr_exists' : NOTE.find((r) => r === reason);
    return note && t(`notes.refusal.${note}`, { max: MAX.sprint, days: MAX.keepDays });
  };
}
