// Renderer build (01 §8: React + Vite). Bundle đo bởi `scripts/size-check.ts` (≤ 1 MB, 01 §3.2).
// Không import Node builtin ở đây: dependency-cruiser cấm `apps/ui` dùng Node (renderer sandboxed).
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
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
