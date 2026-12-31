// Mốc "giao diện vẽ xong" trong log của main (T-16-71). Không có bridge (vite dev) → không làm gì.
import { windowBridge } from '../engine/transport.ts';

/** Gọi ngay sau khi vẽ: báo ở khung hình kế tiếp, khi màn hình đã hiện thật. */
export function reportRendered(): void {
  requestAnimationFrame(() => setTimeout(() => windowBridge()?.reportRendered?.()));
}
