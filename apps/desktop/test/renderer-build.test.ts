// T-16-02: desktop nạp bản build apps/ui (`apps/ui/dist`) vào out/renderer, phục vụ qua aidev://app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inlineCspViolations, stageRenderer } from '../build/renderer.ts';
import { RENDERER_CSP, resolveRendererFile } from '../src/main/renderer-protocol.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev ui '));
  dirs.push(d);
  return d;
}

describe('T-16-02 — renderer = bản build apps/ui', () => {
  it('T-16-02: chép dist (index.html + assets) vào out/renderer, thay nội dung cũ', () => {
    const dist = tmp();
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<div id="root"></div>');
    fs.writeFileSync(path.join(dist, 'assets', 'index-a.js'), '');
    fs.writeFileSync(path.join(dist, 'assets', 'index-a.css'), '');
    const out = path.join(tmp(), 'renderer');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'cu.html'), 'cũ');
    expect(stageRenderer(dist, out).files).toEqual(['assets/index-a.css', 'assets/index-a.js', 'index.html']);
    expect(resolveRendererFile(out, 'aidev://app/assets/index-a.js')).toBe(path.join(out, 'assets', 'index-a.js'));
  });

  it('T-16-02: dist thiếu index.html → lỗi build (không đóng gói renderer rỗng)', () => {
    expect(() => stageRenderer(tmp(), path.join(tmp(), 'renderer'))).toThrow(/index\.html/);
  });

  it('T-16-18: index.html của UI có script / style inline → dừng build (CSP header không nới)', () => {
    const ok = '<html><head><meta http-equiv="x" content="y" /><script type="module" crossorigin src="./assets/a.js"></script><link rel="stylesheet" href="./assets/a.css"></head><body><div id="root"></div></body></html>';
    expect(inlineCspViolations(ok)).toEqual([]);
    expect(inlineCspViolations('<script>alert(1)</script>')).toEqual(['script inline']);
    expect(inlineCspViolations('<script src="a.js">x()</script>')).toEqual(['script inline']);
    expect(inlineCspViolations('<style>body{}</style>')).toEqual(['<style> inline']);
    expect(inlineCspViolations('<div onclick="x()"></div>')).toEqual(['thuộc tính on*=']);
    expect(inlineCspViolations('<div style="color:red"></div>')).toEqual(['thuộc tính style=']);
    const dist = tmp();
    fs.writeFileSync(path.join(dist, 'index.html'), '<div id="root"></div><script>boot()</script>');
    expect(() => stageRenderer(dist, path.join(tmp(), 'renderer'))).toThrow(/vi phạm CSP/);
  });

  it('T-16-18: index.html thật của apps/ui (nếu đã build) không inline', () => {
    const real = path.join(import.meta.dirname, '..', '..', 'ui', 'dist', 'index.html');
    if (fs.existsSync(real)) expect(inlineCspViolations(fs.readFileSync(real, 'utf8'))).toEqual([]);
  });

  it('01 §6.4: CSP header không nới cho UI thật (không unsafe-inline / unsafe-eval, không kết nối mạng)', () => {
    expect(RENDERER_CSP).toContain("style-src 'self'");
    expect(RENDERER_CSP).toContain("connect-src 'none'");
    expect(RENDERER_CSP).not.toMatch(/unsafe-(inline|eval)/);
  });
});
