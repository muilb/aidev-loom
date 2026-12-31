// Trang nạp lười mà tải sẵn được (T-16-63). `lazy` của React luôn hiện chữ "đang tải" ở lần vẽ đầu, kể cả khi mã đã có, và chữ đó đã hiện thì React
// giữ ít nhất 300 ms. Mã đã tải xong thì trang vẽ thẳng, không qua chữ "đang tải".
import { type ComponentType, useContext, useState } from 'react';
import { AttemptContext, retryLazy } from '../components/retry-lazy.ts';

/** `preload`: phần nạp lười nằm trong trang đó, tải tiếp ngay sau trang. */
interface PageModule {
  default: ComponentType;
  preload?: () => Promise<unknown>;
}

export interface Preloadable {
  component: ComponentType;
  /** Tải mã, không vẽ. Gọi nhiều lần vẫn tải một lần; tải lỗi thì lần sau tải lại. */
  preload: () => Promise<unknown>;
}

export function preloadable(load: () => Promise<PageModule>): Preloadable {
  let ready: ComponentType | null = null;
  let loading: Promise<PageModule> | null = null;
  const fetchPage = () =>
    (loading ??= load().then(
      (m) => ((ready = m.default), m),
      (err: unknown) => {
        loading = null;
        throw err;
      },
    ));
  const lazyPage = retryLazy(fetchPage);
  function Page() {
    const attempt = useContext(AttemptContext);
    // Chọn một lần: đổi giữa chừng thì React dựng lại trang và mất những gì đang gõ.
    const [Chosen] = useState<ComponentType>(() => ready ?? lazyPage(attempt));
    return <Chosen />;
  }
  return { component: Page, preload: async () => (await fetchPage()).preload?.() };
}
