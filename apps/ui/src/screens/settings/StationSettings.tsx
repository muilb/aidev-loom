// Settings › Trạm (F12 R26, F17 AC-17-34; T-17-22): chưa nối thì chỉ có phần nối; đã nối thì thông tin trạm và năm giá trị của máy này. Khoá của máy không
// nằm trong dữ liệu màn hình nhận được.
import { DEFAULT_BOARD_SETTINGS, type SettingsView } from '@aidev/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useBoardEvents, useBoardStatus } from '../board/useBoard.ts';
import { Columns } from './Columns.tsx';
import { StationConnect } from './StationConnect.tsx';
import { StationInfo } from './StationInfo.tsx';
import { StationLimits } from './StationLimits.tsx';

export function StationSettings({ view }: { view: Pick<SettingsView, 'board'> }) {
  useBoardEvents();
  const qc = useQueryClient();
  const status = useBoardStatus().data;
  const board = view.board ?? DEFAULT_BOARD_SETTINGS;
  const joined = board.joined !== null;
  const box = useRef<HTMLDivElement>(null);
  // Vừa nối, vừa ngắt hoặc vừa xác nhận dấu mới: phần đang có focus đã mất thì đưa focus về phần mới (NFR-09).
  const certChanged = status?.connection === 'cert_changed';
  useEffect(() => {
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, [joined, certChanged]);
  // Nối hoặc ngắt ở cửa sổ khác: trạng thái tới qua topic, cài đặt thì phải đọc lại.
  const stale = status !== undefined && (status.connection !== 'not_joined') !== joined;
  useEffect(() => {
    if (stale) void qc.invalidateQueries({ queryKey: ['settings.get'] });
  }, [qc, stale]);
  return (
    <div ref={box} className="st-form" tabIndex={-1}>
      {board.joined === null ? <StationConnect board={board} /> : (
        <Columns left={<StationInfo board={board} joined={board.joined} status={status} />} right={<StationLimits board={board} />} />
      )}
    </div>
  );
}
