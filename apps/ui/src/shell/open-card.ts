// Mở Bảng việc ở đúng một thẻ (F17 R23c; T-10-41), từ màn khác hoặc cửa sổ khác.
import type { ShellApi } from './context.tsx';

export function openBoardCard(shell: Pick<ShellApi, 'windowKind' | 'selectedProjectId' | 'setExtra' | 'navigate'>, cardId: string, projectId: string | null | undefined): void {
  // Cửa sổ project luôn ở project của nó; cửa sổ của một session thì chuyển sang cửa sổ làm việc, nơi đó tự đặt project.
  if (shell.windowKind === 'main' && projectId) shell.setExtra({ board: { projectId: projectId === shell.selectedProjectId ? null : projectId } });
  shell.navigate('board', cardId, { kind: 'card', id: cardId });
}
