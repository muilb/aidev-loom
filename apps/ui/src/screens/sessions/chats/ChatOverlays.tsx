// Lớp phủ của danh sách Chats (F04 R8): menu, hộp đổi tên, xác nhận lưu trữ chat đang trả lời. Lệnh là
// `session.rename / archive` như cây (engine huỷ trước nếu chat chưa kết thúc); danh sách tự làm mới qua
// `session_upsert` của chat trên topic `sessions`. Đóng xong trả focus về mục chat vừa thao tác.
import { TERMINAL_STATES, type ApiError, type ChatListItem } from '@aidev/contracts';
import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { tKey } from '../../../i18n/keys.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { archiveSession } from '../common/archive.ts';
import { ConfirmDialog, RenameDialog } from '../tree/TreeDialogs.tsx';
import { ChatMenu, type ChatMenuAction } from './ChatMenu.tsx';
import { chatItemState } from './model.ts';

export type ChatOverlay =
  | { type: 'menu'; chat: ChatListItem; at: { x: number; y: number } }
  | { type: 'rename'; chat: ChatListItem }
  | { type: 'confirmArchive'; chat: ChatListItem }
  | null;

/** Hỏi xác nhận khi chat đang trả lời / đang chờ chạy (chưa kết thúc, không rảnh) — F04 R8 "như F01 R8". */
export function archiveNeedsConfirm(chat: Pick<ChatListItem, 'state' | 'waitingFor'>): boolean {
  return !TERMINAL_STATES.includes(chat.state) && chatItemState(chat) !== 'idle';
}

export interface ChatCommands {
  rename(chat: ChatListItem, title: string): Promise<void>;
  archive(chat: ChatListItem): Promise<void>;
  error: ApiError | null;
}

export function useChatCommands(): ChatCommands {
  const engine = useEngine();
  const [error, setError] = useState<ApiError | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(toApiError(err));
    }
  }, []);
  return {
    error,
    rename: (chat, title) => run(() => engine.call('session.rename', { sessionId: chat.id, title })),
    archive: (chat) => run(() => archiveSession(engine, chat.id)),
  };
}

export interface ChatOverlaysProps {
  overlay: ChatOverlay;
  setOverlay: Dispatch<SetStateAction<ChatOverlay>>;
  commands: ChatCommands;
  /** Trả focus về mục chat sau khi đóng lớp phủ. */
  refocus(): void;
}

export function ChatOverlays({ overlay, setOverlay, commands, refocus }: ChatOverlaysProps) {
  const close = () => {
    setOverlay(null);
    queueMicrotask(refocus);
  };
  const onAction = (a: ChatMenuAction, chat: ChatListItem) => {
    if (a === 'rename') return setOverlay({ type: 'rename', chat });
    if (archiveNeedsConfirm(chat)) return setOverlay({ type: 'confirmArchive', chat });
    close();
    void commands.archive(chat);
  };
  return (
    <>
      <ChatMenu
        chat={overlay?.type === 'menu' ? overlay.chat : null}
        at={overlay?.type === 'menu' ? overlay.at : { x: 0, y: 0 }}
        onAction={onAction}
        onClose={() => {
          setOverlay((o) => (o?.type === 'menu' ? null : o));
          queueMicrotask(refocus);
        }}
      />
      {overlay?.type === 'rename' && (
        <RenameDialog
          node={overlay.chat}
          heading={tKey('f04:list.renameTitle')}
          onClose={close}
          onSave={(title) => {
            close();
            if (title !== overlay.chat.title) void commands.rename(overlay.chat, title);
          }}
        />
      )}
      {overlay?.type === 'confirmArchive' && (
        <ConfirmDialog
          kind="archiveChat"
          node={overlay.chat}
          onClose={close}
          onConfirm={() => {
            close();
            void commands.archive(overlay.chat);
          }}
        />
      )}
    </>
  );
}

/** Mở menu tại một điểm màn hình (chuột phải: điểm bấm; bàn phím: góc dưới trái của mục). */
export type OpenChatMenu = (chat: ChatListItem, at: { x: number; y: number }) => void;

/**
 * Trạng thái menu + lớp phủ của danh sách. Đóng xong trả focus về mục đã mở menu: tìm lại theo `data-chat-id` vì danh
 * sách ảo có thể đã dựng lại phần tử.
 */
export function useChatMenu(scrollRef: RefObject<HTMLElement | null>) {
  const [overlay, setOverlay] = useState<ChatOverlay>(null);
  const commands = useChatCommands();
  const lastId = useRef<string | null>(null);
  const open: OpenChatMenu = (chat, at) => {
    lastId.current = chat.id;
    setOverlay({ type: 'menu', chat, at });
  };
  const refocus = () => {
    const items = scrollRef.current?.querySelectorAll<HTMLElement>('[data-chat-id]') ?? [];
    for (const el of items) if (el.dataset['chatId'] === lastId.current) return el.focus();
  };
  const overlays: ChatOverlaysProps = { overlay, setOverlay, commands, refocus };
  return { open, commands, overlays };
}
