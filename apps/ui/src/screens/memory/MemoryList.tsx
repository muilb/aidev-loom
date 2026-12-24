// Danh sách mục của màn Memory (F15 R55 phần Phase 2; T-15-17): mục nhóm + cá nhân, mỗi dòng tiêu đề, loại, phạm vi, trạng
// thái, nhãn "cần xác minh" kèm lý do, tag, số lần được chèn / đọc 30 ngày. Chữ của kho hiện qua `text.ts` (đã che, ký tự vô
// hình thấy được), `<bdi>` để chữ RTL không đảo dòng. "Tải thêm" lấy trang sau (cursor).
import type { MemoryListItem } from '@aidev/contracts';
import { useTranslation } from 'react-i18next';
import { toApiError } from '../../engine/transport.ts';
import { shownName, shownText } from './text.ts';
import type { useMemoryList } from './useMemory.ts';

type ListQuery = ReturnType<typeof useMemoryList>;

const itemKey = (i: Pick<MemoryListItem, 'scope' | 'id'>): string => `${i.scope}:${i.id}`;

function Row({ item, selected, onSelect }: { item: MemoryListItem; selected: boolean; onSelect(): void }) {
  const { t } = useTranslation('f15');
  return (
    <li>
      <button type="button" className="mm-item" aria-current={selected ? 'true' : undefined} data-status={item.status} onClick={onSelect}>
        <span className="mm-item-title">
          <bdi>{shownName(item.title)}</bdi>
          {item.status !== 'active' && <span className="mm-badge">{t(`status.${item.status}`)}</span>}
          {item.needsVerify !== null && <span className="mm-badge mm-verify">⚠ {t('row.needsVerify')}</span>}
        </span>
        <span className="mm-item-meta">
          {item.kind} · {t(`scope.${item.scope}`)} · {t('row.usage', { injected: item.injected30d, read: item.read30d })}
        </span>
        {item.summary !== '' && (
          <span className="mm-item-desc">
            <bdi>{shownText(item.summary)}</bdi>
          </span>
        )}
        {item.tags.length > 0 && (
          <span className="mm-item-meta">
            {item.tags.map((tag, i) => (
              <span key={i} className="mm-tag">
                #<bdi>{shownName(tag)}</bdi>
              </span>
            ))}
          </span>
        )}
        {item.needsVerify !== null && (
          <span className="mm-item-warn">
            {t('row.verifyReason')} <bdi>{shownText(item.needsVerify)}</bdi>
          </span>
        )}
      </button>
    </li>
  );
}

export interface MemoryListProps {
  q: ListQuery;
  /** `id` của mục đang mở (`memory.get` tìm theo `id`). */
  selectedId: string | null;
  onSelect(item: MemoryListItem): void;
}

export function MemoryList({ q, selectedId, onSelect }: MemoryListProps) {
  const { t } = useTranslation('f15');
  if (q.data === undefined) {
    if (!q.isError) return <p role="status">{t('common:status.loading')}</p>;
    return (
      <p className="mm-error" role="alert">
        {t('list.loadFailed', { code: toApiError(q.error).code })}{' '}
        <button type="button" className="sh-btn" onClick={() => void q.refetch()}>
          {t('list.retry')}
        </button>
      </p>
    );
  }
  if (q.data.length === 0) return <p className="mm-hint">{t('list.empty')}</p>;
  return (
    <>
      <ul className="mm-list" aria-label={t('list.label')}>
        {q.data.map((item) => (
          <Row key={itemKey(item)} item={item} selected={selectedId === item.id} onSelect={() => onSelect(item)} />
        ))}
      </ul>
      {q.isFetchNextPageError && (
        <p className="mm-error" role="alert">
          {t('list.loadFailed', { code: toApiError(q.error).code })}
        </p>
      )}
      {q.hasNextPage && (
        <button type="button" className="sh-btn" aria-disabled={q.isFetchingNextPage} onClick={() => !q.isFetchingNextPage && void q.fetchNextPage()}>
          {t('list.loadMore')}
        </button>
      )}
    </>
  );
}
