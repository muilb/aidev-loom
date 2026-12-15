// Menu chuột phải của một chat trong danh sách Chats (F04 R8): Đổi tên, Lưu trữ. Chat không nằm trong cây (F01 R2) nên
// đây là chỗ duy nhất thao tác trên chat. Mở bằng chuột phải hoặc `Shift+F10` / phím Menu như menu của cây (F01 §5).
import type { ChatListItem } from '@aidev/contracts';
import { DropdownMenu } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { tKey } from '../../../i18n/keys.ts';
import '../tree/tree.css';

export type ChatMenuAction = 'rename' | 'archive';

const LABEL: Record<ChatMenuAction, string> = {
  rename: tKey('f01:menu.rename'),
  archive: tKey('f01:menu.archive'),
};

/** Chat đã lưu trữ chỉ còn Đổi tên (như cây, F01 R8). */
export function chatMenuActions(chat: Pick<ChatListItem, 'archived'>): ChatMenuAction[] {
  return chat.archived ? ['rename'] : ['rename', 'archive'];
}

export interface ChatMenuProps {
  chat: ChatListItem | null;
  /** Toạ độ màn hình neo menu. */
  at: { x: number; y: number };
  onAction(action: ChatMenuAction, chat: ChatListItem): void;
  onClose(): void;
}

export function ChatMenu({ chat, at, onAction, onClose }: ChatMenuProps) {
  const { t } = useTranslation('f01');
  return (
    <DropdownMenu.Root open={chat !== null} onOpenChange={(open) => !open && onClose()} modal>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden="true" className="st-menu-anchor" style={{ left: at.x, top: at.y }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="st-menu"
          align="start"
          onCloseAutoFocus={(e) => e.preventDefault()}
          aria-label={chat ? t('menu.label', { title: chat.title }) : undefined}
        >
          {chat &&
            chatMenuActions(chat).map((a) => (
              <DropdownMenu.Item key={a} className="st-menu-item" onSelect={() => onAction(a, chat)}>
                {t(LABEL[a])}
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
