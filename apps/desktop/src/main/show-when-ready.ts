// Hiện cửa sổ khi trang đã vẽ xong lần đầu, phóng to nếu cần (F16 R30, T-16-46). Không import electron để test được.
// Phóng to đúng lúc hiện: `maximize()` tự hiện cửa sổ đang ẩn, nên gọi trước khi trang sẵn sàng thì thấy khung trắng, gọi
// sau `show()` thì cửa sổ hiện ở cỡ nhỏ rồi mới nhảy to.

/** Phần BrowserWindow mà module này cần. */
export interface ReadyWindow {
  once(event: 'ready-to-show', cb: () => void): unknown;
  maximize(): void;
  show(): void;
}

export function showWhenReady(win: ReadyWindow, maximized: boolean): void {
  win.once('ready-to-show', () => {
    if (maximized) win.maximize();
    // `maximize()` hiện mà không đưa focus vào cửa sổ; `show()` thì có, và giữ trạng thái phóng to.
    win.show();
  });
}
