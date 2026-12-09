/// <reference lib="dom" />
// Renderer spike: chỉ hiển thị trạng thái engine. Không phải màn hình sản phẩm.
import type { SpikeApi } from './protocol.ts';

const api = (window as unknown as { aidevSpike: SpikeApi }).aidevSpike;
const out = document.getElementById('status');

async function tick(): Promise<void> {
  const s = await api.status();
  if (out) out.textContent = JSON.stringify(s, null, 2);
  if (!s.done) setTimeout(() => void tick(), 500);
}

void tick();
