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

/**
 * T-16-18: CSP header của main (`script-src 'self'; style-src 'self'`) không nới cho UI, nên index.html của bản
 * build không được có script / style inline hay thuộc tính `on*=` / `style=`; có thì dừng build thay vì để UI
 * hỏng lặng lẽ khi chạy. Trả danh sách vi phạm (rỗng = đạt).
 */
export function inlineCspViolations(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc\s*=/i.test(m[1] ?? '') || (m[2] ?? '').trim()) out.push('script inline');
  }
  if (/<style\b/i.test(html)) out.push('<style> inline');
  if (/<[^>]+\son[a-z]+\s*=/i.test(html)) out.push('thuộc tính on*=');
  if (/<[^>]+\sstyle\s*=/i.test(html)) out.push('thuộc tính style=');
  return out;
}

/** Chép `dist` của UI vào `out/renderer`; kiểm có `index.html`, không inline (CSP) và mọi asset là file tĩnh. */
export function stageRenderer(distDir: string, outRenderer: string): { files: string[] } {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) throw new Error(`thiếu ${path.join(distDir, 'index.html')} — vite build hỏng?`);
  const bad = inlineCspViolations(fs.readFileSync(path.join(distDir, 'index.html'), 'utf8'));
  if (bad.length > 0) throw new Error(`index.html của apps/ui vi phạm CSP của desktop (${bad.join(', ')})`);
  fs.rmSync(outRenderer, { recursive: true, force: true });
  fs.cpSync(distDir, outRenderer, { recursive: true });
  const files = (fs.readdirSync(outRenderer, { recursive: true }) as string[])
    .filter((f) => fs.statSync(path.join(outRenderer, f)).isFile())
    .map((f) => f.split(path.sep).join('/'))
    .sort();
  return { files };
}
