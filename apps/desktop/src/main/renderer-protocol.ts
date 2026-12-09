// Renderer được phục vụ qua scheme riêng `aidev://app/…` thay cho `file://` (01 §6.4: không tải nội dung từ xa;
// spike S1 còn dùng file:// — nhờ scheme riêng mà fuse `grantFileProtocolExtraPrivileges` tắt được).
import fs from 'node:fs/promises';
import path from 'node:path';

export const APP_SCHEME = 'aidev';
export const APP_HOST = 'app';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_ENTRY_URL = `${APP_ORIGIN}/index.html`;

/** CSP chặt (01 §6.4): chỉ tài nguyên của chính app, không kết nối mạng, không nhúng. */
export const RENDERER_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export function contentTypeOf(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** URL thuộc renderer của app (`aidev://app/…`) — dùng để kiểm IPC sender. */
export function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST;
  } catch {
    return false;
  }
}

/**
 * Đổi URL `aidev://app/<đường dẫn>` thành file trong `root`; `null` nếu URL không thuộc app hoặc thoát ra khỏi
 * `root` (`..`, đường dẫn tuyệt đối, `\`, ký tự NUL, mã hoá hỏng).
 */
export function resolveRendererFile(root: string, url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.host !== APP_HOST) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (rel.includes('\0') || rel.includes('\\') || rel.includes(':')) return null;
  rel = path.posix.normalize(rel.replace(/^\/+/, ''));
  if (rel === '' || rel === '.' || rel.endsWith('/')) rel = path.posix.join(rel, 'index.html');
  if (rel.startsWith('../') || rel === '..' || path.posix.isAbsolute(rel)) return null;
  const full = path.join(root, ...rel.split('/'));
  const back = path.relative(root, full);
  if (back.startsWith('..') || path.isAbsolute(back)) return null;
  return full;
}

/** Trả lời một request tới scheme của app (đọc file qua fs — hiểu asar trong main). */
export async function serveRendererRequest(root: string, url: string): Promise<Response> {
  const file = resolveRendererFile(root, url);
  if (!file) return new Response('forbidden', { status: 403 });
  try {
    const body = await fs.readFile(file);
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': contentTypeOf(file),
        'content-security-policy': RENDERER_CSP,
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}
