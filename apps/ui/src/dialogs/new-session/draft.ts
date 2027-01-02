// Nội dung đang nhập của hộp thoại Session mới. Hộp thoại đóng là form bị gỡ; khi đóng để mở màn khác theo lời nhắc
// của chính hộp thoại (màn tin cậy, Settings › Bảo mật) thì kho này được giữ lại, lần mở sau dựng form từ đó.
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { Prefilled } from '../../components/attachments/index.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import type { EngineTransport } from '../../engine/transport.ts';
import { chatDraftStore } from '../../shell/unsaved.ts';

export type Draft = Map<'project' | 'workflow' | 'request' | 'params' | 'touched' | 'title' | 'budget' | 'base' | 'attachments' | 'pr', unknown>;

/** `useState` có bản sao trong `draft`: khởi tạo từ bản sao nếu có, mỗi lần đổi thì ghi lại. */
export function useDraftState<T>(draft: Draft, key: Parameters<Draft['get']>[0], init: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (draft.has(key) ? (draft.get(key) as T) : init));
  useEffect(() => {
    draft.set(key, value);
  }, [draft, key, value]);
  return [value, setValue];
}

const marks = new WeakMap<Draft, string>();
let lastMark = 0;
function markOf(draft: Draft): string {
  const key = marks.get(draft) ?? `new-session-${(lastMark += 1)}`;
  marks.set(draft, key);
  return key;
}

/** Phần người dùng tự nhập, không tính phần điền sẵn: phần đó mở lại từ chỗ cũ là có. */
function hasTyped(draft: Draft, prefilled: { request: string; files: readonly Prefilled[] }): boolean {
  const text = (key: 'request' | 'title') => (draft.get(key) as string | undefined) ?? '';
  const files = draft.get('attachments') as readonly unknown[] | undefined;
  return (
    (text('request').trim() !== '' && text('request') !== prefilled.request) ||
    text('title').trim() !== '' ||
    ((draft.get('touched') as ReadonlySet<string> | undefined)?.size ?? 0) > 0 ||
    (files !== undefined && files.length > prefilled.files.length)
  );
}

/**
 * Tính nội dung đang nhập vào số thay đổi sẽ mất khi tải lại cửa sổ (T-12-76). Form bị gỡ vì lỗi lúc vẽ thì dấu vẫn còn; chỉ
 * `clearUnsent` bỏ, khi không còn ai giữ nội dung. Gọi sau mọi `useDraftState` của form, để đọc được giá trị vừa ghi.
 */
export function useUnsentMark(draft: Draft, prefilled: { request: string; files: readonly Prefilled[] }): void {
  const store = chatDraftStore(useEngine());
  useEffect(() => {
    const key = markOf(draft);
    const typed = hasTyped(draft, prefilled);
    if (typed === (store.count(key) > 0)) return;
    if (typed) store.set(key, true);
    else store.clear(key);
  });
}

export const clearUnsent = (engine: EngineTransport, draft: Draft): void => chatDraftStore(engine).clear(markOf(draft));
