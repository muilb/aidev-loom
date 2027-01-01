// Renderer build (01 §8: React + Vite). Bundle đo bởi `scripts/size-check.ts` (code và chữ của từng ngôn ngữ có trần riêng, nạp lúc mở app ≤ 1,5 MiB; 01 §3.2, ADR-039, ADR-048); phần cắt cỡ ở vite-bundle.ts.
// Không import Node builtin ở đây: dependency-cruiser cấm `apps/ui` dùng Node (renderer sandboxed).
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { directReact, dropUnusedParts, splitLocales, pureContracts, pureModules, readOnlyGfm } from './vite-bundle.ts';

/**
 * CSP cho `vite dev` (trình duyệt, engine giả): HMR cần `ws://localhost:5173` và style nội tuyến. Chỉ chèn khi chạy dev
 * server; bản build không có thẻ này — desktop đặt CSP bằng header (T-16-02, T-16-18), thẻ meta trong `dist` chỉ là nhiễu.
 * `@vitejs/plugin-react` chèn một script nội tuyến (preamble của React Refresh) vào HTML của dev server; `script-src 'self'`
 * chặn nó và trang không lên. Không mở `'unsafe-inline'` cho script: cho phép đúng các script nội tuyến có trong HTML bằng
 * hash, tính lúc phục vụ trang.
 */
export const DEV_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://localhost:5173";

/** Nội dung các thẻ `<script>` nội tuyến (không có `src`), đúng từng byte như trình duyệt băm. */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1] ?? '');
}

/** `'sha256-…'` của một script nội tuyến (CSP Level 2). Web Crypto: file này không import Node builtin. */
export async function scriptHash(source: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)));
  return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
}

/** `DEV_CSP` thêm hash của các script nội tuyến vào `script-src`. */
export async function devCspFor(html: string): Promise<string> {
  const hashes = await Promise.all(inlineScripts(html).map(scriptHash));
  return DEV_CSP.replace("script-src 'self'", ["script-src 'self'", ...new Set(hashes)].join(' '));
}

export function devCsp(): Plugin {
  return {
    name: 'aidev-dev-csp',
    apply: 'serve',
    // `post`: chạy sau khi plugin React đã chèn preamble, nên HTML nhận được đã đủ script nội tuyến.
    transformIndexHtml: {
      order: 'post',
      handler: async (html) => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: await devCspFor(html) }, injectTo: 'head-prepend' }],
    },
  };
}

export default defineConfig({
  plugins: [react(), devCsp(), directReact(), splitLocales(), readOnlyGfm(), pureContracts(), dropUnusedParts()],
  // Electron nạp `index.html` qua file:// / custom protocol → đường dẫn tương đối.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Electron 3x = Chromium mới; không cần polyfill.
    target: 'esnext',
    sourcemap: false,
    reportCompressedSize: false,
    rolldownOptions: { treeshake: { moduleSideEffects: pureModules } },
  },
  server: { port: 5173, strictPort: true },
});
