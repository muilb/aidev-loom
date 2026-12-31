// Nội dung đang nhập của hộp thoại Session mới. Hộp thoại đóng là form bị gỡ; khi đóng để mở màn khác theo lời nhắc
// của chính hộp thoại (màn tin cậy, Settings › Bảo mật) thì kho này được giữ lại, lần mở sau dựng form từ đó.
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

export type Draft = Map<'project' | 'workflow' | 'request' | 'params' | 'touched' | 'title' | 'budget' | 'base' | 'attachments' | 'pr', unknown>;

/** `useState` có bản sao trong `draft`: khởi tạo từ bản sao nếu có, mỗi lần đổi thì ghi lại. */
export function useDraftState<T>(draft: Draft, key: Parameters<Draft['get']>[0], init: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (draft.has(key) ? (draft.get(key) as T) : init));
  useEffect(() => {
    draft.set(key, value);
  }, [draft, key, value]);
  return [value, setValue];
}
