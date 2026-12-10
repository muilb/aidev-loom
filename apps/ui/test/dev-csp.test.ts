// T-16-18 (phần UI): thẻ meta CSP chỉ dành cho `vite dev`, bản build (`dist/index.html`) không có (01 §6.4 — CSP của
// desktop đặt bằng header). Hardening của T-16-02.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEV_CSP, devCsp } from '../vite.config.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('T-16-02 hardening: CSP meta chỉ ở dev server', () => {
  it('index.html nguồn không có thẻ CSP (bản build không mang unsafe-inline / ws://localhost)', () => {
    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(html).not.toMatch(/Content-Security-Policy/i);
    expect(html).not.toContain('unsafe-inline');
  });

  it('plugin chỉ áp khi serve, chèn đúng thẻ meta đầu <head>', () => {
    const plugin = devCsp();
    expect(plugin.apply).toBe('serve');
    const transform = plugin.transformIndexHtml as () => unknown;
    expect(transform()).toEqual([
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: DEV_CSP }, injectTo: 'head-prepend' },
    ]);
    expect(DEV_CSP).toContain("script-src 'self'");
  });
});
