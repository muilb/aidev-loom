// Các hàm truyền xuống một danh sách dài (F17 §5; T-17-80): giữ nguyên qua các lần vẽ mà vẫn gọi bản mới nhất, nên dòng nào không đổi thì `memo`
// bỏ qua được. Lúc đưa 100 thẻ đi, bảng và kế hoạch đổi vài trăm lần.
import { useLayoutEffect, useRef, useState } from 'react';

type Actions = Record<string, (...args: never[]) => void>;

export function useStableActions<T extends Actions>(now: T): T {
  const latest = useRef(now);
  useLayoutEffect(() => {
    latest.current = now;
  });
  const [stable] = useState(() => Object.fromEntries(Object.keys(now).map((key) => [key, (...args: never[]) => latest.current[key]?.(...args)])) as T);
  return stable;
}
