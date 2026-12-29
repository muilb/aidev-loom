// Một app mỗi thư mục dữ liệu (F16 R22, T-16-38). Electron khoá theo `userData`, mà `userData` đi theo `AIDEV_HOME`
// (01 §5.1), nên hai `AIDEV_HOME` khác nhau vẫn chạy song song. Mở exe lần hai → lần đó thoát ngay, app đang chạy hiện
// cửa sổ chính (kể cả đang ở khay). Khoá của engine (`engine.lock`) là lớp sau, cho đường mở không qua app.
// Không import electron (test bằng giả lập).
import type { Log } from './log.ts';

export interface InstanceApp {
  requestSingleInstanceLock(): boolean;
  on(event: 'second-instance', listener: () => void): unknown;
  quit(): void;
}

export interface SingleInstance {
  /** `false` = đã có app khác trên thư mục này; đã gọi `quit()`, không được khởi động engine. */
  readonly primary: boolean;
  /** Việc làm khi có lần mở sau. Lần mở tới trước khi gắn: bỏ qua, cửa sổ chính đang tự hiện. */
  onSecond(show: () => void): void;
}

/** Gọi SAU `setPath('userData')` và trước `ready`. */
export function claimSingleInstance(app: InstanceApp, log: Log): SingleInstance {
  let show: (() => void) | null = null;
  const primary = app.requestSingleInstanceLock();
  if (primary) {
    app.on('second-instance', () => {
      log('app:second-instance', {});
      show?.();
    });
  } else {
    log('app:already-running', {});
    app.quit();
  }
  return { primary, onSecond: (cb) => void (show = cb) };
}
