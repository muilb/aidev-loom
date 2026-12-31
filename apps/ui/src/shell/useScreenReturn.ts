// Màn đã mở thì vẫn gắn khi sang màn khác (F16 R4), nên quay lại không gắn lại và không tự đọc lại. Màn hiện dữ liệu có thể đã đổi mà
// engine không báo thì đọc lại ở đây.
import { useEffect, useRef } from 'react';
import { useScreenId, useShell } from './context.tsx';

/** Chạy `run` mỗi lần `active` từ sai thành đúng; lần đầu không chạy, vì lúc gắn đã đọc rồi. */
export function useReturn(active: boolean, run: () => void): void {
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) runRef.current();
    wasActive.current = active;
  }, [active]);
}

/** Chạy `run` mỗi lần người dùng quay lại màn chứa component này. */
export function useScreenReturn(run: () => void): void {
  useReturn(useShell().activeScreen === useScreenId(), run);
}
