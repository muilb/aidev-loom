// Mở một session ở cửa sổ này như bấm trong cây (F01): project của nó thành project đang chọn (F16 R5), màn Sessions rời danh
// sách Chats. Chọn cửa sổ nào (R24, R26) là việc của nơi gọi.
import type { ScreenTarget, ShellApi } from './context.tsx';

/** `projectId` null: session không có project, hoặc project đã gỡ khỏi app → giữ project đang chọn. */
export function showSession(shell: ShellApi, session: { id: string; projectId: string | null }, target?: ScreenTarget): void {
  if (session.projectId !== null) shell.selectProject(session.projectId);
  shell.setExtra({ sessions: { view: 'session' } });
  shell.navigate('sessions', session.id, target);
}
