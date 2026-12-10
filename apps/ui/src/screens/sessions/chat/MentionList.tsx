// Danh sách gợi ý `@` (F04 R4): listbox gắn với ô nhập qua `aria-controls` / `aria-activedescendant` (NFR-09).
import type { MentionState } from './useMention.ts';

export const MENTION_LIST_ID = 'chat-mention-list';
export const mentionOptionId = (i: number) => `${MENTION_LIST_ID}-${i}`;

export function MentionList({ mention, label }: { mention: MentionState; label: string }) {
  if (!mention.open) return null;
  return (
    <ul id={MENTION_LIST_ID} role="listbox" aria-label={label} className="ch-mention">
      {mention.items.map((it, i) => (
        <li
          key={it.path}
          id={mentionOptionId(i)}
          role="option"
          aria-selected={i === mention.active}
          className="ch-mention-item"
          // Giữ focus ở ô nhập: chọn bằng chuột không làm mất con trỏ.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => mention.choose(i)}
        >
          {it.kind === 'dir' ? `${it.path.replace(/\/+$/, '')}/` : it.path}
        </li>
      ))}
    </ul>
  );
}
