// Danh sách gợi ý `@` (F04 R4): listbox gắn với ô nhập qua `aria-controls` / `aria-activedescendant` (NFR-09).
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleCode } from '../common/visibleText.ts';
import './mention.css';
import type { MentionState } from './useMention.ts';

export const MENTION_LIST_ID = 'chat-mention-list';
export const mentionOptionId = (i: number, id = MENTION_LIST_ID) => `${id}-${i}`;

export function MentionList({ mention, label, id = MENTION_LIST_ID }: { mention: MentionState; label: string; id?: string }) {
  const { t } = useTranslation('f04');
  const activeRef = useRef<HTMLLIElement>(null);
  // Chọn bằng ↑ / ↓ tới mục ngoài khung nhìn → cuộn danh sách theo. Không trả kết quả ra ngoài: Chromium trả Promise, React gọi nó như hàm dọn dẹp
  // rồi ném lỗi, mất cả giao diện (T-12-73).
  useEffect(() => {
    void activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [mention.active, mention.open]);
  if (!mention.open) return null;
  return (
    <ul id={id} role="listbox" aria-label={label} className="ch-mention">
      {mention.items.map((it, i) => (
        <li
          key={it.path}
          ref={i === mention.active ? activeRef : undefined}
          id={mentionOptionId(i, id)}
          role="option"
          aria-selected={i === mention.active}
          className="ch-mention-item"
          // Giữ focus ở ô nhập: chọn bằng chuột không làm mất con trỏ.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => mention.choose(i)}
        >
          {it.process && it.process.kind !== 'doc' && <b>{`${t(`process.kind.${it.process.kind}`)} /${visibleCode(it.process.name ?? '')} `}</b>}
          {visibleCode(it.kind === 'dir' ? `${it.path.replace(/\/+$/, '')}/` : it.path)}
        </li>
      ))}
    </ul>
  );
}
