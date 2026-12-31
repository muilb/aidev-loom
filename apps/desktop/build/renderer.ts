// Renderer thật của desktop = bản build `apps/ui` (Vite, `apps/ui/dist`), phục vụ qua `aidev://app/…`
// (renderer-protocol.ts, CSP chặt 01 §6.4). Thay trang giữ chỗ `static/renderer` của T-16-01.
// Gọi hàm `build` của Vite ngay trong tiến trình này để biết giao diện gộp những file nào (giấy phép, T-16-59).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const UI_DIR = path.join('apps', 'ui');

/** Phần API của Vite dùng ở đây (apps/desktop không khai báo Vite). */
interface Vite {
  build(config: { root: string; logLevel: 'warn'; plugins: { name: string; buildEnd(this: { getModuleIds(): Iterable<string> }): void }[] }): Promise<unknown>;
}

/** `vite build` trong `apps/ui`; trả thư mục `dist` và mọi file Vite đã đọc. */
export async function buildUi(repoRoot: string): Promise<{ dist: string; inputs: string[] }> {
  const root = path.join(repoRoot, UI_DIR);
  const vite = (await import(pathToFileURL(createRequire(path.join(root, 'package.json')).resolve('vite')).href)) as Vite;
  const inputs: string[] = [];
  await vite.build({ root, logLevel: 'warn', plugins: [{ name: 'aidev-inputs', buildEnd() { inputs.push(...this.getModuleIds()); } }] });
  return { dist: path.join(root, 'dist'), inputs };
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
