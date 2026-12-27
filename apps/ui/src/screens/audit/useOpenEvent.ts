// Bấm một event ở màn Audit → mở session của nó tại event đó, trong tab Sự kiện (F13 R5, T-13-18).
// Cửa sổ project chỉ mở session của chính nó (F16 R24): session khác mở ở cửa sổ chính, khi đó chỉ tới session vì main chưa
// nhận đích `event`. Session chat không có tab Sự kiện → mở chat.
import { useProjectList } from '../../shell/screen-project/useScreenProject.ts';
import { useLockedProjectId, useShell } from '../../shell/context.tsx';
import { showSession } from '../../shell/open-session.ts';
import { navigateTarget, windowNavBridge } from '../../shell/window-bridge.ts';
import type { SessionRef } from './model.ts';

export function useOpenEvent(): (session: SessionRef, eventId: number) => void {
  const shell = useShell();
  const locked = useLockedProjectId();
  const projects = useProjectList();
  return (session, eventId) => {
    if (locked !== null && session.projectId !== locked) {
      windowNavBridge()?.focusMain(navigateTarget('sessions', session.id, undefined, session.projectId));
      return;
    }
    // Project đã gỡ không thành project đang chọn (F16 R5). Chưa đọc được danh sách thì giữ id.
    const known = projects === undefined || projects.some((p) => p.id === session.projectId);
    showSession(shell, { id: session.id, projectId: known ? session.projectId : null }, { kind: 'event', id: String(eventId) });
  };
}
