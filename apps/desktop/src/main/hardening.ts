// Electron hardening (01 §6.4): contextIsolation + sandbox, không Node trong renderer, chặn window.open /
// điều hướng / webview, từ chối mọi quyền trình duyệt trừ ghi clipboard của chính app (T-16-43), không tải nội dung từ
// xa, một preload API tối thiểu.
// Fuse của bản phát hành nằm ở build/electron-builder.yml (ADR-001).
import type { App, Session, WebPreferences } from 'electron';
import { APP_SCHEME, isAppUrl } from './renderer-protocol.ts';

export function secureWebPreferences(preload: string, isPackaged: boolean): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    spellcheck: false,
    devTools: !isPackaged,
  };
}

/** Scheme renderer được phép nạp. `devtools:` chỉ có ở bản dev (bản đóng gói tắt devTools). */
const ALLOWED_SCHEMES = new Set([`${APP_SCHEME}:`, 'devtools:', 'data:']);

/** Chỉ tài nguyên của chính app; mọi http(s)/ws(s)/file/ftp… đều bị huỷ. */
export function isAllowedRequestUrl(url: string): boolean {
  try {
    return ALLOWED_SCHEMES.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** Mẫu URL cho `webRequest.onBeforeRequest`: các scheme có thể đi ra ngoài app. */
export const BLOCKED_REQUEST_FILTER = {
  urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file://*/*', 'ftp://*/*'],
};

/**
 * Quyền duy nhất được cấp: ghi clipboard (các nút Sao chép gọi `navigator.clipboard.writeText`), chỉ cho khung chính của
 * trang `aidev://app/…`. Đọc clipboard và mọi quyền khác vẫn bị từ chối; thiếu thông tin về trang hoặc khung → từ chối.
 */
export function isAllowedPermission(permission: string, from: { url: string | undefined; isMainFrame: boolean }): boolean {
  return permission === 'clipboard-sanitized-write' && from.isMainFrame === true && from.url !== undefined && isAppUrl(from.url);
}

export function hardenSession(ses: Session): void {
  // Chromium hỏi cả hai handler (kiểm trước, xin sau) nên hai nơi dùng cùng một luật.
  ses.setPermissionRequestHandler((_wc, permission, cb, d) => cb(isAllowedPermission(permission, { url: d.requestingUrl, isMainFrame: d.isMainFrame })));
  ses.setPermissionCheckHandler((_wc, permission, origin, d) =>
    isAllowedPermission(permission, { url: d.requestingUrl ?? origin, isMainFrame: d.isMainFrame }),
  );
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest(BLOCKED_REQUEST_FILTER, (details, cb) => cb({ cancel: !isAllowedRequestUrl(details.url) }));
}

export function hardenWebContents(app: App): void {
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (ev) => ev.preventDefault());
    contents.on('will-redirect', (ev) => ev.preventDefault());
    contents.on('will-attach-webview', (ev) => ev.preventDefault());
  });
}
