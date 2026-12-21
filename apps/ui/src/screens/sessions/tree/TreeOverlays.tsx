// Lớp phủ của cây: menu session, hộp đổi tên, hộp xác nhận (F01 R8, AC-01-06, AC-01-07). Đóng xong trả focus về
// dòng đang chọn trong cây để thao tác tiếp chỉ bằng bàn phím.
import { TERMINAL_STATES, type SessionNode } from '@aidev/contracts';
import type { Dispatch, SetStateAction } from 'react';
import { SessionMenu, type SessionMenuAction } from './SessionMenu.tsx';
import { ConfirmDialog, RenameDialog, type ConfirmKind } from './TreeDialogs.tsx';
import type { TreeCommands } from './useTreeCommands.ts';

export type Overlay =
  | { type: 'menu'; node: SessionNode; at: { x: number; y: number } }
  | { type: 'rename'; node: SessionNode }
  | { type: 'confirm'; kind: ConfirmKind; node: SessionNode }
  | null;

export interface TreeOverlaysProps {
  overlay: Overlay;
  setOverlay: Dispatch<SetStateAction<Overlay>>;
  commands: TreeCommands;
  onOpenInNewWindow?: (node: SessionNode) => void;
  /** Trả focus về cây sau khi đóng lớp phủ. */
  refocus(): void;
}

export function TreeOverlays({ overlay, setOverlay, commands, onOpenInNewWindow, refocus }: TreeOverlaysProps) {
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
      case 'openWindow':
        close();
        return onOpenInNewWindow?.(node);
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
        onAction={onAction}
        onClose={() => {
          setOverlay((o) => (o?.type === 'menu' ? null : o));
          queueMicrotask(refocus);
        }}
      />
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
