// T-16-18 (phần UI): thẻ meta CSP chỉ dành cho `vite dev`, bản build (`dist/index.html`) không có (01 §6.4 — CSP của
// desktop đặt bằng header). Hardening của T-16-02. Dev server: preamble nội tuyến của plugin React được cho phép bằng hash,
// không bằng `'unsafe-inline'`.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IndexHtmlTransformHook } from 'vite';
import { describe, expect, it } from 'vitest';
import { DEV_CSP, devCsp, devCspFor, inlineScripts } from '../vite.config.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Dạng preamble `@vitejs/plugin-react` chèn khi serve (nội dung đổi theo phiên bản; hash tính lúc chạy). */
const PREAMBLE = '\nimport { injectIntoGlobalHook } from "/@react-refresh";\ninjectIntoGlobalHook(window);\n';
const HTML = `<html><head><script type="module" src="/@vite/client"></script><script type="module">${PREAMBLE}</script></head><body></body></html>`;
const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

describe('T-16-02 hardening: CSP meta chỉ ở dev server', () => {
  it('index.html nguồn không có thẻ CSP (bản build không mang unsafe-inline / ws://localhost)', () => {
    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(html).not.toMatch(/Content-Security-Policy/i);
    expect(html).not.toContain('unsafe-inline');
  });

  it('plugin chỉ áp khi serve, chạy sau plugin khác, chèn thẻ meta đầu <head> có hash của preamble', async () => {
    const plugin = devCsp();
    expect(plugin.apply).toBe('serve');
    const hook = plugin.transformIndexHtml as { order: string; handler: IndexHtmlTransformHook };
    expect(hook.order).toBe('post');
    const tags = await hook.handler.call({} as never, HTML, {} as never);
    expect(tags).toEqual([
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: DEV_CSP.replace("script-src 'self'", `script-src 'self' ${sha(PREAMBLE)}`) }, injectTo: 'head-prepend' },
    ]);
  });

  it('script: chỉ thêm hash, không bao giờ unsafe-inline / unsafe-eval; không có script nội tuyến → như cũ', async () => {
    const csp = await devCspFor(HTML);
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
    expect(scriptSrc.trim()).toBe(`script-src 'self' ${sha(PREAMBLE)}`);
    expect(await devCspFor('<script src="/a.js"></script>')).toBe(DEV_CSP);
  });

  it('chỉ lấy script nội tuyến, giữ đúng từng byte (kể cả xuống dòng), bỏ script có src', () => {
    expect(inlineScripts(`${HTML}<SCRIPT>a()</SCRIPT><script data-x src = "b.js"></script>`)).toEqual([PREAMBLE, 'a()']);
  });
});
