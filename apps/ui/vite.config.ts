// Renderer build (01 §8: React + Vite). Bundle đo bởi `scripts/size-check.ts` (≤ 1 MB, 01 §3.2).
// Không import Node builtin ở đây: dependency-cruiser cấm `apps/ui` dùng Node (renderer sandboxed).
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * CSP cho `vite dev` (trình duyệt, engine giả): HMR cần `ws://localhost:5173` và style nội tuyến. Chỉ chèn khi chạy dev
 * server; bản build không có thẻ này — desktop đặt CSP bằng header (T-16-02, T-16-18), thẻ meta trong `dist` chỉ là nhiễu.
 */
export const DEV_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://localhost:5173";

export function devCsp(): Plugin {
  return {
    name: 'aidev-dev-csp',
    apply: 'serve',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: DEV_CSP }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig({
  plugins: [react(), devCsp()],
  // Electron nạp `index.html` qua file:// / custom protocol → đường dẫn tương đối.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Electron 3x = Chromium mới; không cần polyfill.
    target: 'esnext',
    sourcemap: false,
    reportCompressedSize: false,
  },
  server: { port: 5173, strictPort: true },
});
