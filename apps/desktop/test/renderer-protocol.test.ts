import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APP_ENTRY_URL,
  RENDERER_CSP,
  contentTypeOf,
  resolveRendererFile,
  serveRendererRequest,
} from '../src/main/renderer-protocol.ts';

// Gốc có khoảng trắng như đường dẫn cài đặt thật trên Windows.
let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev renderer '));
  fs.mkdirSync(path.join(root, 'assets'));
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>aidev</title>');
  fs.writeFileSync(path.join(root, 'assets', 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(path.dirname(root), 'aidev-secret.txt'), 'x');
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(path.join(path.dirname(root), 'aidev-secret.txt'), { force: true });
});

describe('01 §6.4 — renderer phục vụ qua aidev://app', () => {
  it('đổi URL của app thành file trong gốc renderer', () => {
    expect(resolveRendererFile(root, APP_ENTRY_URL)).toBe(path.join(root, 'index.html'));
    expect(resolveRendererFile(root, 'aidev://app/')).toBe(path.join(root, 'index.html'));
    expect(resolveRendererFile(root, 'aidev://app/assets/app.js?v=1#x')).toBe(path.join(root, 'assets', 'app.js'));
    expect(resolveRendererFile(root, 'aidev://app/assets/')).toBe(path.join(root, 'assets', 'index.html'));
  });

  it('URL parser kẹp `..` / `%2e%2e` về gốc — không bao giờ ra thư mục cha', () => {
    for (const u of ['aidev://app/../aidev-secret.txt', 'aidev://app/%2e%2e/aidev-secret.txt', 'aidev://app/a/../../aidev-secret.txt']) {
      expect(resolveRendererFile(root, u), u).toBe(path.join(root, 'aidev-secret.txt'));
    }
  });

  it.each([
    'aidev://app/assets/..%2f..%2faidev-secret.txt',
    'aidev://app/..%5caidev-secret.txt',
    'aidev://app/C:%5cWindows%5cwin.ini',
    'aidev://app/%00index.html',
    'aidev://app/%E0%A4%A',
    'aidev://other/index.html',
    'file:///C:/Windows/win.ini',
    'https://app/index.html',
    'không phải url',
  ])('từ chối URL ngoài gốc hoặc ngoài app: %s', (url) => {
    expect(resolveRendererFile(root, url)).toBeNull();
  });

  it('trả file kèm CSP chặt và nosniff', async () => {
    const r = await serveRendererRequest(root, APP_ENTRY_URL);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(r.headers.get('content-security-policy')).toBe(RENDERER_CSP);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await r.text()).toContain('<title>aidev</title>');
  });

  it('403 khi thoát khỏi gốc, 404 khi thiếu file', async () => {
    expect((await serveRendererRequest(root, 'aidev://app/assets/..%2f..%2faidev-secret.txt')).status).toBe(403);
    expect((await serveRendererRequest(root, 'aidev://app/khong-co.js')).status).toBe(404);
  });

  it('CSP không cho kết nối mạng, script ngoài hay nhúng', () => {
    expect(RENDERER_CSP).toContain("default-src 'none'");
    expect(RENDERER_CSP).toContain("connect-src 'none'");
    expect(RENDERER_CSP).toContain("script-src 'self'");
    expect(RENDERER_CSP).not.toContain('unsafe');
  });

  it('content-type theo đuôi file', () => {
    expect(contentTypeOf('a.JS')).toBe('text/javascript; charset=utf-8');
    expect(contentTypeOf('a.woff2')).toBe('font/woff2');
    expect(contentTypeOf('a.bin')).toBe('application/octet-stream');
  });
});
