// Trạng thái gợi ý `@` của ô nhập (F04 R4): mở khi đang gõ `@prefix`, ↑/↓ chọn, Enter/Tab chèn, Esc đóng.
// Bàn phím đi trước phím gửi của ô nhập: khi danh sách mở, Enter chèn đường dẫn chứ không gửi (NFR-09).
import type { Id, RepoSource } from '@aidev/contracts';
import { useState, type KeyboardEvent, type RefObject } from 'react';
import { activeMention, insertPath } from './mention.ts';
import { matching } from './process.ts';
import { useFileSuggestions } from './useFileSuggestions.ts';

export interface MentionItem {
  path: string;
  kind: 'file' | 'dir';
  /** Lệnh hay skill của repo: hiện tên gọi trước đường dẫn. */
  process?: RepoSource;
}

export interface MentionState {
  items: MentionItem[];
  open: boolean;
  active: number;
  /** Gọi sau mỗi lần đổi nội dung / con trỏ. */
  track(text: string, caret: number): void;
  /** `true` nếu phím đã được danh sách gợi ý xử lý. */
  onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): boolean;
  choose(index: number): void;
}

export function useMention(
  projectId: Id | null,
  text: string,
  setText: (t: string) => void,
  ref: RefObject<HTMLTextAreaElement | null>,
  sources: readonly RepoSource[] = [],
  onPicked?: (path: string) => void,
): MentionState {
  const [caret, setCaret] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const m = projectId === null ? null : activeMention(text, caret);
  const live = m !== null && dismissedAt !== m.start ? m : null;
  const files = useFileSuggestions(projectId, live ? live.prefix : null);
  const process: MentionItem[] = live ? matching(live.prefix, sources).map((f) => ({ path: f.path, kind: 'file', process: f })) : [];
  const items = [...process, ...files.filter((f) => !process.some((p) => p.path === f.path))];
  const open = live !== null && items.length > 0;

  const track = (t: string, c: number) => {
    setCaret(c);
    setActive(0);
    if (activeMention(t, c) === null) setDismissedAt(null);
  };

  const choose = (index: number) => {
    const item = items[index];
    if (!live || !item) return;
    const r = insertPath(text, live, caret, item);
    setText(r.text);
    onPicked?.(item.path);
    setCaret(r.caret);
    setActive(0);
    setDismissedAt(r.keepOpen ? null : live.start);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(r.caret, r.caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !live) return false;
    const n = items.length;
    switch (e.key) {
      case 'ArrowDown':
        setActive((a) => (a + 1) % n);
        break;
      case 'ArrowUp':
        setActive((a) => (a - 1 + n) % n);
        break;
      case 'Enter':
      case 'Tab':
        if (e.shiftKey) return false;
        choose(Math.min(active, n - 1));
        break;
      case 'Escape':
        setDismissedAt(live.start);
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  };

  return { items, open, active: Math.min(active, Math.max(items.length - 1, 0)), track, onKeyDown, choose };
}
