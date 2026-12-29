// Lệnh nối trạm dùng chung cho Settings › Trạm và ô ghép ở Projects › Tổng quan (F17 §6; T-17-22).
import type { ApiInput } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

type StationCommand = 'board.confirmCert' | 'board.join' | 'board.leave' | 'board.linkProject';
/** Mọi dữ liệu đổi theo khi nối, ngắt hoặc ghép; `settings.get` giữ địa chỉ, dấu và danh tính trạm cấp. */
const STATION_KEYS = ['settings.get', 'board.status', 'board.projects', 'board.get'] as const;

export function useStationCommand<N extends StationCommand>(name: N) {
  const engine = useEngine();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ApiInput<N>) => engine.call(name, input),
    onSuccess: () => Promise.all(STATION_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

/** Lý do có câu riêng (`error.<lý do>`); lý do khác hiện mã lỗi. */
const REASONS = ['cert_not_confirmed', 'cert_changed', 'invite_invalid', 'too_many_attempts', 'station_offline', 'station_version', 'not_joined', 'project_exists', 'project_not_found', 'station_project_not_found', 'limit_reached', 'board_too_large', 'key_storage_unavailable', 'not_implemented'] as const;

export function useStationError(): (error: unknown) => string {
  const { t } = useTranslation('f17');
  return (error) => {
    const { code, reason } = toApiError(error);
    const known = REASONS.find((r) => r === reason);
    return known ? t(`error.${known}`) : t('error.other', { code });
  };
}
