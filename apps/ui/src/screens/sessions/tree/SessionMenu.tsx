// Menu chuột phải của session trong cây (F01 R8 — mục Phase 1: Đổi tên, Ghim, Lưu trữ, Huỷ khi chạy, Mở trong cửa
// sổ mới, Sao chép yêu cầu; Phase 2, T-01-13: Mở PR, Sao chép tên branch; T-01-14: Chạy lại, Mở thư mục worktree). Mở bằng chuột phải hoặc
// `Shift+F10` / phím Menu (AC-01-07): Radix DropdownMenu có điều khiển, neo tại điểm bấm / dòng đang focus; mũi tên + Enter chọn mục, Escape
// đóng và trả focus về cây. Thứ tự mục theo R8.
import { TERMINAL_STATES, type SessionNode } from '@aidev/contracts';
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { tKey } from '../../../i18n/keys.ts';
import { displayState } from '../common/status.ts';

export type SessionMenuAction =
  | 'rename' | 'pin' | 'unpin' | 'archive' | 'stop' | 'rerun' | 'openWindow' | 'openFolder' | 'openPr' | 'copyBranch' | 'copyRequest';

const LABEL: Record<SessionMenuAction, string> = {
  rename: tKey('f01:menu.rename'),
  pin: tKey('f01:menu.pin'),
  unpin: tKey('f01:menu.unpin'),
  archive: tKey('f01:menu.archive'),
  stop: tKey('f01:menu.stop'),
  rerun: tKey('f01:menu.rerun'),
  openWindow: tKey('f01:menu.openWindow'),
  openFolder: tKey('f01:menu.openFolder'),
  openPr: tKey('f01:menu.openPr'),
  copyBranch: tKey('f01:menu.copyBranch'),
  copyRequest: tKey('f01:menu.copyRequest'),
};

export interface SessionMenuOptions {
  canOpenWindow: boolean;
  /** Có hộp thoại Session mới để mở ("Chạy lại"); vắng = không hiện mục. */
  canRerun?: boolean;
}

/**
 * Mục hiện cho một session. Huỷ chỉ khi chưa kết thúc và không phải chat đang rảnh; Chạy lại ở mọi trạng thái (Q6: chỉ mở hộp thoại,
 * không có tác dụng phụ); cửa sổ mới khi khung hỗ trợ; Mở thư mục worktree khi session có worktree — cây biết qua `branch`, cùng nguồn
 * `workspace` với khối `git` của `session.get` (`nodeLinks` / `sessionGit` của lõi); PR / branch khi có.
 */
export function sessionMenuActions(node: SessionNode, opts: SessionMenuOptions): SessionMenuAction[] {
  const out: SessionMenuAction[] = ['rename', node.pinned ? 'unpin' : 'pin'];
  if (!node.archived) out.push('archive');
  if (!TERMINAL_STATES.includes(node.state) && displayState(node) !== 'idle') out.push('stop');
  if (opts.canRerun) out.push('rerun');
  if (opts.canOpenWindow) out.push('openWindow');
  if (node.branch) out.push('openFolder');
  if (node.prUrl) out.push('openPr');
  if (node.branch) out.push('copyBranch');
  out.push('copyRequest');
  return out;
}

export interface SessionMenuProps {
  node: SessionNode | null;
  /** Toạ độ màn hình neo menu. */
  at: { x: number; y: number };
  canOpenWindow: boolean;
  canRerun?: boolean;
  onAction(action: SessionMenuAction, node: SessionNode): void;
  onClose(): void;
}

export function SessionMenu({ node, at, canOpenWindow, canRerun = false, onAction, onClose }: SessionMenuProps) {
  const { t } = useTranslation('f01');
  return (
    <DropdownMenu.Root open={node !== null} onOpenChange={(open) => !open && onClose()} modal>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden="true" className="st-menu-anchor" style={{ left: at.x, top: at.y }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="st-menu" align="start" onCloseAutoFocus={(e) => e.preventDefault()} aria-label={node ? t('menu.label', { title: node.title }) : undefined}>
          {node &&
            sessionMenuActions(node, { canOpenWindow, canRerun }).map((a) => (
              <DropdownMenu.Item key={a} className={`st-menu-item${a === 'stop' ? ' st-menu-danger' : ''}`} onSelect={() => onAction(a, node)}>
                {t(LABEL[a])}
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
