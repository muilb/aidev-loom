// Lớp phủ của cây: menu session, hộp đổi tên, hộp xác nhận (F01 R8, AC-01-06, AC-01-07). Đóng xong trả focus về
// dòng đang chọn trong cây để thao tác tiếp chỉ bằng bàn phím.
import { TERMINAL_STATES, type Id, type ProjectBrief, type SessionNode } from '@aidev/contracts';
import type { Dispatch, SetStateAction } from 'react';
import type { OpenNewSessionOptions } from '../../../dialogs/new-session/index.ts';
import { ProjectMenu } from './ProjectMenu.tsx';
import { SessionMenu, type SessionMenuAction } from './SessionMenu.tsx';
import { ConfirmDialog, RenameDialog, type ConfirmKind } from './TreeDialogs.tsx';
import type { TreeCommands } from './useTreeCommands.ts';

export type Overlay =
  | { type: 'menu'; node: SessionNode; at: { x: number; y: number } }
  | { type: 'projectMenu'; project: ProjectBrief; at: { x: number; y: number } }
  | { type: 'rename'; node: SessionNode }
  | { type: 'confirm'; kind: ConfirmKind; node: SessionNode }
  | null;

export interface TreeOverlaysProps {
  overlay: Overlay;
  setOverlay: Dispatch<SetStateAction<Overlay>>;
  commands: TreeCommands;
  onOpenInNewWindow?: (node: SessionNode) => void;
  /** Mở project trong cửa sổ mới (F16 R23). */
  onOpenProjectWindow?: ((projectId: Id) => void) | undefined;
  /** Mở hộp thoại Session mới điền sẵn ("Chạy lại", F01 R8); vắng = không hiện mục. */
  onRerun?: ((opts: OpenNewSessionOptions) => void) | undefined;
  /** Trả focus về cây sau khi đóng lớp phủ. */
  refocus(): void;
}

export function TreeOverlays({ overlay, setOverlay, commands, onOpenInNewWindow, onOpenProjectWindow, onRerun, refocus }: TreeOverlaysProps) {
  const close = () => {
    setOverlay(null);
    queueMicrotask(refocus);
  };

  const onAction = (a: SessionMenuAction, node: SessionNode) => {
    switch (a) {
      case 'rename':
        return setOverlay({ type: 'rename', node });
      case 'pin':
      case 'unpin':
        close();
        return void commands.setPinned(node, a === 'pin');
      case 'archive':
        if (!TERMINAL_STATES.includes(node.state)) return setOverlay({ type: 'confirm', kind: 'archiveRunning', node });
        close();
        return void commands.archive(node);
      case 'stop':
        return setOverlay({ type: 'confirm', kind: 'stop', node });
      case 'rerun':
        close();
        return void (onRerun && commands.rerun(node, onRerun));
      case 'openWindow':
        close();
        return onOpenInNewWindow?.(node);
      case 'openFolder':
        close();
        return void commands.openFolder(node);
      case 'openPr':
        close();
        return void commands.openPr(node);
      case 'copyBranch':
        close();
        return void commands.copyBranch(node);
      case 'copyRequest':
        close();
        return void commands.copyRequest(node);
    }
  };

  return (
    <>
      <SessionMenu
        node={overlay?.type === 'menu' ? overlay.node : null}
        at={overlay?.type === 'menu' ? overlay.at : { x: 0, y: 0 }}
        canOpenWindow={onOpenInNewWindow !== undefined}
        canRerun={onRerun !== undefined}
        onAction={onAction}
        onClose={() => {
          setOverlay((o) => (o?.type === 'menu' ? null : o));
          queueMicrotask(refocus);
        }}
      />
      {overlay?.type === 'projectMenu' && <ProjectMenu project={overlay.project} at={overlay.at} onOpenWindow={(id) => onOpenProjectWindow?.(id)} onClose={close} />}
      {overlay?.type === 'rename' && (
        <RenameDialog
          node={overlay.node}
          onClose={close}
          onSave={(title) => {
            close();
            if (title !== overlay.node.title) void commands.rename(overlay.node, title);
          }}
        />
      )}
      {overlay?.type === 'confirm' && (
        <ConfirmDialog
          kind={overlay.kind}
          node={overlay.node}
          onClose={close}
          onConfirm={() => {
            close();
            void (overlay.kind === 'stop' ? commands.stop(overlay.node) : commands.archive(overlay.node));
          }}
        />
      )}
    </>
  );
}
