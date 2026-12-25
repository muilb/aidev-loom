// `Ctrl+Shift+N` (F16 R13, AC-16-04; F09 R7): mở việc "Cần bạn" cũ nhất — session của nó ở màn Sessions, kèm đích
// `approval` để thẻ cuộn tới và nhận focus. Không có việc chờ hoặc không đọc được → màn Cần bạn.
import type { ApprovalSummary } from '@aidev/contracts';
import { useEffect, useRef } from 'react';
import { useEngine } from '../engine/EngineProvider.tsx';
import type { ShellApi } from './context.tsx';
import { type MainWindowNavigation, navigateTarget, windowNavBridge } from './window-bridge.ts';

type ApprovalRef = Pick<ApprovalSummary, 'id' | 'sessionId' | 'projectId'>;

/** Approval mở ngay ở cửa sổ này, không hỏi main. Cửa sổ chính: chỉ khi không có project (không thể có cửa sổ riêng). */
function opensHere(shell: ShellApi, a: ApprovalRef): boolean {
  if (shell.windowKind === 'session') return shell.state.locations.sessions === a.sessionId;
  return a.projectId === shell.windowProjectId;
}

/**
 * Mở session của một approval, kèm đích là thẻ của nó, ở đúng cửa sổ (R26): cửa sổ riêng của project nếu đang mở, không thì
 * cửa sổ chính; main chọn cửa sổ. Dùng chung: `Ctrl+Shift+N`, màn Cần bạn. Không có bridge: cửa sổ chính mở tại chỗ.
 */
export function openApproval(shell: ShellApi, a: ApprovalRef): void {
  const bridge = windowNavBridge();
  if (opensHere(shell, a) || (shell.windowKind === 'main' && !bridge)) showApproval(shell, a);
  else bridge?.focusMain(navigateTarget('sessions', a.sessionId, { kind: 'approval', id: a.id }, a.projectId));
}

function showApproval(shell: ShellApi, a: ApprovalRef): void {
  // Như bấm session trong cây: project của nó thành project đang chọn (R5).
  if (a.projectId !== null) shell.selectProject(a.projectId);
  shell.setExtra({ sessions: { view: 'session' } });
  shell.navigate('sessions', a.sessionId, { kind: 'approval', id: a.id });
}

/**
 * Cửa sổ chính / cửa sổ project nhận điều hướng qua main (cửa sổ khác, thông báo OS — R11, R12, R26). Main đã chọn cửa sổ nên
 * luôn mở tại chỗ, không gửi lại. Session mở như bấm trong cây: project của nó thành project đang chọn (R5).
 */
export function openFromMain(shell: ShellApi, { screen, location, target, projectId }: MainWindowNavigation): void {
  if (screen === 'sessions' && location && target?.kind === 'approval') {
    showApproval(shell, { id: target.id, sessionId: location, projectId: projectId ?? null });
    return;
  }
  if (screen === 'sessions' && location) {
    if (projectId) shell.selectProject(projectId);
    shell.setExtra({ sessions: { view: 'session' } });
  }
  shell.navigate(screen, location, target);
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
