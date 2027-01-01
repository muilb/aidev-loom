// Những gì mất khi cửa sổ tải lại trang: bản nháp trong kho của cửa sổ, tin đang soạn của các chat (T-12-72),
// và nội dung đang nhập ở hộp Session mới (T-12-76).
// Tin đang soạn ở kho riêng theo engine, không phải kho của App, vì đóng cửa sổ hỏi theo số bản nháp cài đặt trong kho đó.
import { useCallback, useSyncExternalStore } from 'react';
import { useMaybeEngine } from '../engine/EngineProvider.tsx';
import type { EngineTransport } from '../engine/transport.ts';
import { createDraftStore, type DraftStore, useDraftsIn } from './drafts.ts';

const chats = new WeakMap<EngineTransport, DraftStore>();

/** Kho tin đang soạn, khoá `<sessionId>/<phần>`; hộp Session mới dùng khoá `new-session-<n>`. */
export function chatDraftStore(engine: EngineTransport): DraftStore {
  const store = chats.get(engine) ?? createDraftStore();
  chats.set(engine, store);
  return store;
}

/** Số chat đang có chữ hoặc file chưa gửi; lỗi của lần gửi trước không phải là thứ mất đi. */
const unsentChats = (store: DraftStore): number =>
  new Set(store.keys('').filter((k) => !k.endsWith('/error')).map((k) => k.split('/')[0])).size;

const NONE = () => () => undefined;

/** Số thay đổi chưa lưu, chưa gửi của cửa sổ; mỗi chat đang soạn tính là một. */
export function useUnsaved(): number {
  const engine = useMaybeEngine();
  const store = engine && chatDraftStore(engine);
  const unsent = useSyncExternalStore(store?.subscribe ?? NONE, useCallback(() => (store ? unsentChats(store) : 0), [store]));
  return useDraftsIn('') + unsent;
}
