// Giá trị chỉ đổi sau khi ngừng đổi `ms` mili giây: ô tìm và ô soạn không hỏi engine ở mỗi phím gõ.
import { useEffect, useState } from 'react';

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
