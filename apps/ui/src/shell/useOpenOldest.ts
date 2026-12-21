// `Ctrl+Shift+N` (F16 R13, AC-16-04; F09 R7): mở việc "Cần bạn" cũ nhất — session của nó ở màn Sessions, kèm đích
// `approval` để thẻ cuộn tới và nhận focus. Không có việc chờ hoặc không đọc được → màn Cần bạn.
import type { ApprovalSummary } from '@aidev/contracts';
import { useEffect, useRef } from 'react';
import { useEngine } from '../engine/EngineProvider.tsx';
import type { ShellApi } from './context.tsx';
import { navigateTarget, windowNavBridge } from './window-bridge.ts';

/** Mở session của một approval, kèm đích là thẻ của nó. */
export function openApproval(shell: ShellApi, a: Pick<ApprovalSummary, 'id' | 'sessionId' | 'projectId'>): void {
  if (shell.windowKind === 'session' && shell.state.locations.sessions !== a.sessionId) {
    // Cửa sổ phụ chỉ của một session (R12): session khác mở ở cửa sổ chính, không thay session của cửa sổ này.
    // Bridge chưa chở đích thẻ (T-16-33), nên bên kia chỉ mở session.
    windowNavBridge()?.focusMain(navigateTarget('sessions', a.sessionId));
    return;
  }
  // Như bấm session trong cây: project của nó thành project đang chọn (R5).
  if (a.projectId !== null) shell.selectProject(a.projectId);
  shell.setExtra({ sessions: { view: 'session' } });
  shell.navigate('sessions', a.sessionId, { kind: 'approval', id: a.id });
}

export function useOpenOldest(shell: ShellApi): void {
  const engine = useEngine();
  const shellRef = useRef(shell);
  useEffect(() => {
    shellRef.current = shell;
  });
  const { registerCommand } = shell;
  useEffect(() => {
    let busy = false;
    const run = async (): Promise<void> => {
      // Giữ phím / bấm liên tiếp khi chưa có trả lời: một lần đọc là đủ.
      if (busy) return;
      busy = true;
      const from = shellRef.current.state.history;
      // Cũ nhất trước (contract). Lỗi → coi như không có gì để mở thẳng; màn Cần bạn tự đọc và báo lỗi.
      const oldest = await engine.call('approvals.pending', { limit: 1 }).then((page) => page.items[0], () => undefined);
      busy = false;
      const now = shellRef.current;
      // Người dùng đã đi chỗ khác trong lúc chờ → không kéo về.
      if (now.state.history !== from) return;
      if (oldest) openApproval(now, oldest);
      else now.navigate('needsYou');
    };
    return registerCommand('needsYou.openOldest', () => void run());
  }, [engine, registerCommand]);
}
