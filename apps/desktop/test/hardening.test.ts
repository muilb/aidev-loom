import { describe, expect, it } from 'vitest';
import { BLOCKED_REQUEST_FILTER, isAllowedRequestUrl, secureWebPreferences } from '../src/main/hardening.ts';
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
