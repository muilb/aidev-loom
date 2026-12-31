// Gắn hộp thoại Session mới (F02) vào khung (F16): lệnh toàn cục `session.new` (Ctrl+N, nút `+` của sidebar Sessions)
// mở hộp thoại với project đang chọn (F02 R1); bấm Bắt đầu → chọn project + sang màn Sessions ngay với id tạm, tạo xong thì thành session đó (R8);
// lỗi `audit_unavailable` → Settings › Bảo mật (F12 R12b); project cần tin cậy lại → Projects › Tổng quan, repo chưa có `checks.yaml` → Projects › Checks (F02 R7). Khung render component này bên trong `ShellContext`.
// `children` (tuỳ chọn) dùng được `useNewSessionDialog()` để mở với workflow chọn sẵn.
import type { ReactNode } from 'react';
import { useLockedProjectId, useShell, useShortcutCommand } from '../../shell/context.tsx';
import { NewSessionDialogProvider, useNewSessionDialog } from './NewSessionProvider.tsx';

function SessionNewCommand() {
  const { open } = useNewSessionDialog();
  const shell = useShell();
  useShortcutCommand('session.new', () => open({ projectId: shell.selectedProjectId }));
  return null;
}

export function NewSessionShellBinding({ children }: { children?: ReactNode }) {
  const shell = useShell();
  return (
    <NewSessionDialogProvider
      lockedProjectId={useLockedProjectId() ?? undefined}
      onPending={(p) => {
        if (p.projectId !== null) shell.selectProject(p.projectId);
        shell.navigate('sessions', p.id);
      }}
      onCreated={(s, pendingId) => {
        if (pendingId !== undefined) shell.settlePending('sessions', pendingId, s.id);
      }}
      onPendingFailed={(id) => shell.settlePending('sessions', id, null)}
      onOpenSecurity={() => shell.navigate('settings', 'security')}
      onOpenTrust={(projectId) => {
        shell.navigate('projects', projectId);
        shell.setExtra({ projects: { tab: 'overview' } });
      }}
      onOpenChecks={(projectId) => {
        shell.navigate('projects', projectId);
        shell.setExtra({ projects: { tab: 'checks' } });
      }}
    >
      <SessionNewCommand />
      {children}
    </NewSessionDialogProvider>
  );
}
