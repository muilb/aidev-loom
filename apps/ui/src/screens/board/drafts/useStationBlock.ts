// Vì sao chưa tạo được thẻ từ màn thẻ nháp (F17 R44, AC-17-57): chưa nối trạm, chưa ghép project, mất kết nối, lệch phiên bản. Vẫn soạn và chép được.
import type { BoardSnapshot } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { useBoardStatus } from '../useBoard.ts';

export interface StationBlock {
  /** Chưa biết thì `undefined`; `null` = chưa có bảng nào để xem. */
  board: BoardSnapshot | null | undefined;
  online: boolean;
  /** `null` = tạo được, hoặc còn đang đọc. */
  reason: string | null;
  /** Nơi người dùng tự gỡ được. */
  fix: 'station' | 'project' | null;
}

export function useStationBlock(projectId: string): StationBlock {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const statusQuery = useBoardStatus();
  const status = statusQuery.data;
  // Màn này không phải Bảng việc nên không giành chỗ nghe trực tiếp của bảng khác (R24).
  const boardQuery = useQuery({ queryKey: ['board.get', { projectId }], queryFn: () => engine.call('board.get', { projectId, opened: false }) });
  const board = boardQuery.data?.board;
  const online = status?.connection === 'online';
  const blocked = (reason: string | null, fix: StationBlock['fix'] = null): StationBlock => ({ board, online, reason, fix });
  const loadError = (e: unknown) => blocked(t('main.loadError', { code: toApiError(e).code }));
  switch (status?.connection) {
    case undefined:
      return statusQuery.isError ? loadError(statusQuery.error) : blocked(null);
    case 'online':
      if (board === undefined && boardQuery.isError) return loadError(boardQuery.error);
      return board === null ? blocked(t('unlinked.text'), 'project') : blocked(null);
    case 'not_joined':
      return blocked(t('error.not_joined'), 'station');
    case 'cert_changed':
      return blocked(t('band.cert'), 'station');
    case 'revoked':
      return blocked(t('band.revoked'), 'station');
    case 'version_mismatch':
      return blocked(status?.outdated ? t(`band.${status.outdated}`) : t('band.version'));
    default:
      return blocked(t(status?.connection === 'connecting' ? 'band.connecting' : 'band.offline'));
  }
}
