// Khung chính đang ở danh sách Chats (F01 R2) — nhớ qua `ui.sessions.view = 'chats'` (F16 R10, khung C1 giữ giá trị này).
// Session đang mở do khung giữ (`useScreenLocation`); ở đây chỉ còn cờ "đang xem Chats" khi không mở session nào.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { SETTINGS_KEY } from './tree/useCollapsedProjects.ts';

export function useChatsView(): [boolean, (on: boolean) => void] {
  const engine = useEngine();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => engine.call('settings.get', {}) });
  const [local, setLocal] = useState<boolean | null>(null);
  const on = local ?? settings.data?.ui.sessions.view === 'chats';
  const set = (next: boolean) => {
    if (next === on) return;
    setLocal(next);
    if (!next) return; // Rời Chats: khung ghi lại `view` theo session đang mở.
    engine.call('settings.update', { ui: { sessions: { view: 'chats', openSessionId: null } } }).then(
      (s) => qc.setQueryData(SETTINGS_KEY, s),
      () => {}, // Không lưu được: vẫn ở Chats trong phiên này.
    );
  };
  return [on, set];
}
