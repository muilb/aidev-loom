// Cảnh báo trước khi ngắt trạm hoặc bỏ ghép project (F17 R3, R25, R26; T-17-22): thẻ máy này đang giữ và thay đổi chưa gửi.
import type { ApiOutput } from '@aidev/contracts';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useSettings } from '../settings/hooks.ts';

const heldBy = (deviceId: string, { board }: ApiOutput<'board.get'>): number =>
  board?.cards.filter(({ card, claim }) => card.state === 'doing' && claim?.deviceId === deviceId).length ?? 0;

export interface HeldWarningProps {
  projectIds: readonly string[];
  /** Ngắt trạm thì thẻ không nhận được kết quả nữa; bỏ ghép thì chỉ không xem và không trả thẻ được từ máy này. */
  action: 'leave' | 'unlink';
  /** Lớp chữ cảnh báo của màn đang dùng. */
  className: string;
}

/** Đặt trong thân hộp thoại, nên chỉ đọc bảng khi hộp đang mở. */
export function HeldWarning({ projectIds, action, className }: HeldWarningProps) {
  const { t } = useTranslation('f17');
  const engine = useEngine();
  const deviceId = useSettings().data?.board?.joined?.deviceId;
  const boards = useQueries({
    queries: projectIds.map((projectId) => ({ queryKey: ['board.get', { projectId }], queryFn: () => engine.call('board.get', { projectId, opened: false }) })),
  });
  if (deviceId === undefined) return null;
  if (boards.some((b) => b.isPending)) return <p role="status">{t('held.counting')}</p>;
  const held = boards.reduce((sum, b) => sum + (b.data ? heldBy(deviceId, b.data) : 0), 0);
  return (
    <div role="status">
      {held > 0 && <p className={className}>{t(`held.${action}`, { count: held })}</p>}
      {boards.some((b) => b.data === undefined) && <p className={className}>{t('held.unknown')}</p>}
    </div>
  );
}
