// Danh sách Chats ở khung chính (F01 R2, F04 R8): ô tìm (engine lọc theo tiêu đề / tin nhắn đầu, AC-04-09),
// mỗi mục: ký hiệu trạng thái (chat chờ lượt sau là ○ rảnh — F04 R2b), tiêu đề, project, đoạn tin nhắn đầu.
// Danh sách ảo hoá (TanStack Virtual) + nút "Tải thêm" theo cursor.
// Menu chuột phải (hoặc `Shift+F10` / phím Menu) của một mục: Đổi tên, Lưu trữ (F04 R8, ChatOverlays).
import type { ChatListItem, Id } from '@aidev/contracts';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { STATE_LABEL, STATE_SYMBOL } from '../common/status.ts';
import { ChatOverlays, useChatMenu, type OpenChatMenu } from './ChatOverlays.tsx';
import { chatItemState } from './model.ts';
import { useChatList } from './useChatList.ts';
import './chats.css';

const ROW_PX = 56;

export interface ChatsListProps {
  /** Mở chat ở khung chính. */
  onOpen(id: Id): void;
  /** Cửa sổ project (F16 R24): chỉ chat của project này. */
  onlyProject?: Id | undefined;
}

function isMenuKey(e: KeyboardEvent): boolean {
  return e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey);
}

function ChatItemView({ chat, onOpen, onMenu }: { chat: ChatListItem; onOpen(id: Id): void; onMenu: OpenChatMenu }) {
  const { t } = useTranslation(['f04', 'f01']);
  const s = chatItemState(chat);
  const onContextMenu = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    onMenu(chat, { x: e.clientX, y: e.clientY });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!isMenuKey(e)) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    onMenu(chat, { x: r.left, y: r.bottom });
  };
  return (
    <button type="button" className="chats-item" data-chat-id={chat.id} onClick={() => onOpen(chat.id)} onContextMenu={onContextMenu} onKeyDown={onKeyDown}>
      <span className={`st st-${s}`} aria-hidden="true">
        {STATE_SYMBOL[s]}
      </span>
      <span className="visually-hidden">{t(STATE_LABEL[s])}:</span>{' '}
      <span className="chats-item-title">{chat.title}</span>
      {chat.projectName !== null && <span className="chats-item-project">{chat.projectName}</span>}
      {chat.archived && <span className="chats-item-tag">{t('list.archived')}</span>}
      <span className="chats-item-first">{chat.firstMessage}</span>
    </button>
  );
}

export function ChatsList({ onOpen, onlyProject }: ChatsListProps) {
  const { t } = useTranslation(['f04', 'common']);
  const [raw, setRaw] = useState('');
  const { items, query, query$ } = useChatList(raw, onlyProject);
  const scrollRef = useRef<HTMLDivElement>(null);
  const menu = useChatMenu(scrollRef);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_PX,
    getItemKey: (i) => items[i]?.id ?? i,
    overscan: 8,
  });

  let body;
  if (query$.error) body = <p role="alert">{t('list.loadFailed', { code: toApiError(query$.error).code })}</p>;
  else if (query$.isPending) body = <p role="status">{t('common:status.loading')}</p>;
  else if (items.length === 0) body = <p role="status">{query ? t('list.noMatch', { query }) : t('list.empty')}</p>;

  return (
    <section className="chats" aria-label={t('list.title')}>
      <h2 className="chats-title">{t('list.title')}</h2>
      <input
        type="search"
        className="chats-search"
        aria-label={t('list.search')}
        placeholder={t('list.searchPlaceholder')}
        value={raw}
        maxLength={200}
        onChange={(e) => setRaw(e.target.value)}
      />
      {body ?? (
        <div ref={scrollRef} role="list" aria-label={t('list.title')} className="chats-scroll">
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((v) => {
              const chat = items[v.index];
              if (!chat) return null;
              return (
                <div
                  key={v.key}
                  role="listitem"
                  data-index={v.index}
                  ref={virtualizer.measureElement}
                  className="chats-row"
                  style={{ transform: `translateY(${v.start}px)` }}
                >
                  <ChatItemView chat={chat} onOpen={onOpen} onMenu={menu.open} />
                </div>
              );
            })}
          </div>
        </div>
      )}
      {menu.commands.error && (
        <p className="chats-error" role="alert">
          {t('f01:actionFailed', { code: menu.commands.error.code })}
        </p>
      )}
      {query$.hasNextPage && (
        <button type="button" className="chats-more" disabled={query$.isFetchingNextPage} onClick={() => void query$.fetchNextPage()}>
          {t('list.more')}
        </button>
      )}
      <ChatOverlays {...menu.overlays} />
    </section>
  );
}
