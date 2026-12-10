// Danh sách Chats ở khung chính (F01 R2, F04 R8): ô tìm (engine lọc theo tiêu đề / tin nhắn đầu, AC-04-09),
// mỗi mục: ký hiệu trạng thái (chat chờ lượt sau là ○ rảnh — F04 R2b), tiêu đề, project, đoạn tin nhắn đầu.
// Danh sách ảo hoá (TanStack Virtual) + nút "Tải thêm" theo cursor.
import type { ChatListItem, Id } from '@aidev/contracts';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../../engine/transport.ts';
import { STATE_LABEL, STATE_SYMBOL } from '../common/status.ts';
import { chatItemState } from './model.ts';
import { useChatList } from './useChatList.ts';
import './chats.css';

const ROW_PX = 56;

export interface ChatsListProps {
  /** Mở chat ở khung chính. */
  onOpen(id: Id): void;
}

function ChatItemView({ chat, onOpen }: { chat: ChatListItem; onOpen(id: Id): void }) {
  const { t } = useTranslation(['f04', 'f01']);
  const s = chatItemState(chat);
  return (
    <button type="button" className="chats-item" onClick={() => onOpen(chat.id)}>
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

export function ChatsList({ onOpen }: ChatsListProps) {
  const { t } = useTranslation(['f04', 'common']);
  const [raw, setRaw] = useState('');
  const { items, query, query$ } = useChatList(raw);
  const scrollRef = useRef<HTMLDivElement>(null);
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
                  <ChatItemView chat={chat} onOpen={onOpen} />
                </div>
              );
            })}
          </div>
        </div>
      )}
      {query$.hasNextPage && (
        <button type="button" className="chats-more" disabled={query$.isFetchingNextPage} onClick={() => void query$.fetchNextPage()}>
          {t('list.more')}
        </button>
      )}
    </section>
  );
}
