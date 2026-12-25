import type { Session } from 'electron';
import { describe, expect, it } from 'vitest';
import { BLOCKED_REQUEST_FILTER, hardenSession, isAllowedRequestUrl, secureWebPreferences } from '../src/main/hardening.ts';
import { engineEnv } from '../src/main/engine-env.ts';

describe('01 §6.4 — hardening', () => {
  it('webPreferences: contextIsolation + sandbox, không Node, không webview; devTools tắt ở bản đóng gói', () => {
    const p = secureWebPreferences('C:\\Program Files\\aidev\\preload.cjs', true);
    expect(p).toMatchObject({
      preload: 'C:\\Program Files\\aidev\\preload.cjs',
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      devTools: false,
    });
    expect(secureWebPreferences('x', false).devTools).toBe(true);
  });

  it('chỉ cho request tới scheme của app; huỷ http(s), ws(s), file, ftp', () => {
    expect(isAllowedRequestUrl('aidev://app/index.html')).toBe(true);
    for (const u of ['https://example.com/', 'http://127.0.0.1:3000/', 'ws://localhost/', 'wss://x/', 'file:///C:/x', 'ftp://x/']) {
      expect(isAllowedRequestUrl(u), u).toBe(false);
    }
    expect(isAllowedRequestUrl('rác')).toBe(false);
    expect(BLOCKED_REQUEST_FILTER.urls).toEqual(expect.arrayContaining(['http://*/*', 'https://*/*', 'file://*/*']));
  });

  it('01 §6.3: env của engine có NoDefaultCurrentDirectoryInExePath=1, giữ phần còn lại', () => {
    const env = engineEnv({ Path: 'C:\\Windows', X: undefined, AIDEV_HOME: 'D:\\a b' });
    expect(env).toEqual({ Path: 'C:\\Windows', AIDEV_HOME: 'D:\\a b', NoDefaultCurrentDirectoryInExePath: '1' });
  });
});

describe('T-16-43 — quyền trình duyệt: chỉ ghi clipboard của chính app', () => {
  type Details = { requestingUrl?: string; isMainFrame: boolean };
  type Ask = (permission: string, d: Details, origin?: string) => boolean;

  /** Gắn `hardenSession` vào session giả, trả hai handler thật dưới dạng hỏi → được / không. */
  function handlers(): { request: Ask; check: Ask; device: () => boolean } {
    type RequestHandler = (wc: null, permission: string, cb: (ok: boolean) => void, d: Details) => void;
    type CheckHandler = (wc: null, permission: string, origin: string, d: Details) => boolean;
    let onRequest: RequestHandler | undefined;
    let onCheck: CheckHandler | undefined;
    let onDevice: (() => boolean) | undefined;
    hardenSession({
      setPermissionRequestHandler: (h: RequestHandler) => void (onRequest = h),
      setPermissionCheckHandler: (h: CheckHandler) => void (onCheck = h),
      setDevicePermissionHandler: (h: () => boolean) => void (onDevice = h),
      webRequest: { onBeforeRequest: () => undefined },
    } as unknown as Session);
    return {
      request: (permission, d) => {
        const answers: boolean[] = [];
        onRequest?.(null, permission, (ok) => answers.push(ok), d);
        expect(answers).toHaveLength(1);
        return answers[0] === true;
      },
      check: (permission, d, origin = '') => onCheck?.(null, permission, origin, d) === true,
      device: () => onDevice?.() === true,
    };
  }

  const WRITE = 'clipboard-sanitized-write';
  const MAIN = 'aidev://app/index.html';
  const PROJECT = 'aidev://app/index.html?window=project&projectId=01J0000000000000000000000A';

  it('T-16-43: khung chính của trang app (cửa sổ chính, cửa sổ project) được ghi clipboard ở cả hai handler', () => {
    const { request, check } = handlers();
    for (const requestingUrl of [MAIN, PROJECT]) {
      expect(request(WRITE, { requestingUrl, isMainFrame: true }), requestingUrl).toBe(true);
      expect(check(WRITE, { requestingUrl, isMainFrame: true }), requestingUrl).toBe(true);
    }
    // Handler kiểm có thể không kèm `requestingUrl`: khi đó xét theo origin.
    expect(check(WRITE, { isMainFrame: true }, 'aidev://app/')).toBe(true);
  });

  it('T-16-43: trang khác, khung con, hoặc không rõ trang thì không được ghi clipboard', () => {
    const { request, check } = handlers();
    for (const requestingUrl of ['https://example.com/', 'aidev://khac/index.html', 'https://app/', 'data:text/html,x', 'about:blank', 'file:///C:/x', '', 'rác']) {
      expect(request(WRITE, { requestingUrl, isMainFrame: true }), requestingUrl).toBe(false);
      // URL của trang quyết định, kể cả khi origin báo là app.
      expect(check(WRITE, { requestingUrl, isMainFrame: true }, 'aidev://app/'), requestingUrl).toBe(false);
    }
    expect(request(WRITE, { requestingUrl: MAIN, isMainFrame: false })).toBe(false);
    expect(check(WRITE, { requestingUrl: MAIN, isMainFrame: false })).toBe(false);
    expect(request(WRITE, { isMainFrame: true })).toBe(false);
    expect(check(WRITE, { isMainFrame: true }, 'https://example.com/')).toBe(false);
    expect(check(WRITE, { isMainFrame: true })).toBe(false);
  });

  it('T-16-43: đọc clipboard và mọi quyền khác vẫn bị từ chối, kể cả với trang của app', () => {
    const { request, check, device } = handlers();
    const others = ['clipboard-read', 'media', 'geolocation', 'notifications', 'fullscreen', 'openExternal', 'fileSystem', 'midi', 'pointerLock', 'hid', 'serial', 'usb', 'unknown'];
    for (const p of others) {
      expect(request(p, { requestingUrl: MAIN, isMainFrame: true }), p).toBe(false);
      expect(check(p, { requestingUrl: MAIN, isMainFrame: true }, 'aidev://app/'), p).toBe(false);
    }
    expect(device()).toBe(false);
  });
});
