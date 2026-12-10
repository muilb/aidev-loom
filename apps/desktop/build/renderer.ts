// Renderer thật của desktop = bản build `apps/ui` (Vite, `apps/ui/dist`), phục vụ qua `aidev://app/…`
// (renderer-protocol.ts, CSP chặt 01 §6.4). Thay trang giữ chỗ `static/renderer` của T-16-01.
// Chạy vite bằng node của tiến trình hiện tại (không qua shell / pnpm), giống scripts/size-check.ts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const UI_DIR = path.join('apps', 'ui');

/** `vite build` trong `apps/ui`; trả thư mục `dist`. */
export function buildUi(repoRoot: string): string {
  const uiDir = path.join(repoRoot, UI_DIR);
  const req = createRequire(path.join(uiDir, 'package.json'));
  const pkgJson = req.resolve('vite/package.json');
  const bin = (JSON.parse(fs.readFileSync(pkgJson, 'utf8')) as { bin: Record<string, string> }).bin['vite'];
  if (!bin) throw new Error('vite/package.json không có bin "vite"');
  execFileSync(process.execPath, [path.join(path.dirname(pkgJson), bin), 'build', '--logLevel', 'warn'], {
    cwd: uiDir,
    stdio: 'inherit',
  });
  return path.join(uiDir, 'dist');
}

/** Chép `dist` của UI vào `out/renderer`; kiểm có `index.html` và mọi asset là file tĩnh (không có thư mục lạ). */
export function stageRenderer(distDir: string, outRenderer: string): { files: string[] } {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) throw new Error(`thiếu ${path.join(distDir, 'index.html')} — vite build hỏng?`);
  fs.rmSync(outRenderer, { recursive: true, force: true });
  fs.cpSync(distDir, outRenderer, { recursive: true });
  const files = (fs.readdirSync(outRenderer, { recursive: true }) as string[])
    .filter((f) => fs.statSync(path.join(outRenderer, f)).isFile())
    .map((f) => f.split(path.sep).join('/'))
    .sort();
  return { files };
}
