// Trạm giả phải đóng được ở mọi lúc, không thì test dùng nó treo ở bước dọn.
import tls from 'node:tls';
import { expect, it, vi } from 'vitest';
import { fakeStation } from './station.ts';

it('trạm giả đóng xong ngay cả khi có kết nối chưa bắt tay TLS xong', async () => {
  const s = await fakeStation(() => undefined);
  const app = tls.connect({ port: s.port, host: '127.0.0.1' }).on('error', () => undefined);
  // Node bắt đầu bắt tay ở `connect`: bỏ đi thì kết nối mở mà đứng ở đó.
  app.removeAllListeners('connect');
  try {
    await vi.waitFor(async () => expect(await s.sockets()).toBe(1), { timeout: 2000 });
    // Bắt tay mà xong thì phía app không tin chứng chỉ tự ký và ngắt ngay: còn nối là chưa bắt tay xong.
    await new Promise((ok) => setTimeout(ok, 300));
    expect(await s.sockets()).toBe(1);
    await s.close();
    expect(await s.sockets()).toBe(0);
  } finally {
    app.destroy();
  }
}, 5000);
