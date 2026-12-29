// Trạm giả phải đóng được ở mọi lúc, không thì test dùng nó treo ở bước dọn.
import net from 'node:net';
import { expect, it, vi } from 'vitest';
import { fakeStation } from './station.ts';

it('trạm giả đóng xong ngay cả khi có kết nối chưa bắt tay TLS xong', async () => {
  const s = await fakeStation(() => undefined);
  const app = net.connect(s.port, '127.0.0.1').on('error', () => undefined);
  try {
    await vi.waitFor(async () => expect(await s.sockets()).toBe(1));
    await s.close();
    expect(await s.sockets()).toBe(0);
  } finally {
    app.destroy();
  }
}, 3000);
