// Nút đưa tới nơi tự gỡ được khi chưa tạo được thẻ (AC-17-57; T-17-88). Tách khỏi thanh tạo: chỉ phần này cần khung app để chuyển màn.
import { useTranslation } from 'react-i18next';
import { useShell } from '../../../shell/context.tsx';
import type { StationBlock } from './useStationBlock.ts';

export function StationFix({ fix, projectId }: { fix: NonNullable<StationBlock['fix']>; projectId: string }) {
  const { t } = useTranslation('f17');
  const { navigate } = useShell();
  return (
    <button type="button" className="sh-btn" onClick={() => (fix === 'station' ? navigate('settings', 'station') : navigate('projects', projectId))}>
      {t(fix === 'station' ? 'guide.openSettings' : 'unlinked.open')}
    </button>
  );
}
