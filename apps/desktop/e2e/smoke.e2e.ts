/// <reference lib="dom" />
// Smoke bản đóng gói E2E (ADR-008) bằng Playwright `_electron`: cửa sổ hiện, renderer đã hardening (01 §6.4),
// bridge `window.aidev` (T-16-02) gọi engine-host trong utilityProcess, một kết nối subscribe (NFR-03),
// claude.exe + vendor Codex (ADR-001, T-06-31) và better-sqlite3 (ADR-005) nằm trong app.asar.unpacked.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { unzip } from './unzip.ts';
import { CODEX_EXE_REL, devCodexVendorDir, providerCodexPackageJson } from '../build/vendor.ts';
import { LICENSES_DIR } from '../build/licenses.ts';
import { checkPackagedCodex, checkPackagedLicenses, checkPackagedWorkflows } from '../scripts/package-check.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNPACKED = path.join(ROOT, 'release', 'e2e', 'win-unpacked');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(UNPACKED, 'aidev.exe');
const SESSION_A = 'session:01J0000000000000000000000A';
const SESSION_B = 'session:01J0000000000000000000000B';
const SESSION_ID = '01J0000000000000000000000C';

/** Móc main chỉ có ở bản E2E (`__AIDEV_E2E__`, src/main/e2e-hooks.ts). Hàm evaluate chạy trong main. */
type HookGlobal = {
  __aidevE2E: {
    aidevHome: string;
    engineReady(): Promise<{ pid: number; startupMs: number; audit: string }>;
    engineState(): string;
    hubStats(): { engineTopics: number; windowSubscriptions: number };
    shellOpened(): { kind: string; target: string }[];
    replies(): string[];
  };
};

/** `window.aidev` như renderer thấy (kiểu tối thiểu cho test). */
type Bridge = {
  call(name: string, input: unknown): Promise<unknown>;
  subscribe(topic: string, cb: (events: unknown[]) => void): () => void;
  dialog: { pickFolder(): Promise<string | null> };
  audit: {
    state(): Promise<AuditState>;
    rotateKey(): Promise<AuditState>;
    resetKey(reason: string): Promise<AuditState>;
  };
  window: {
    openSession(sessionId: string): void;
    focusMain(target?: unknown): void;
    onNavigate(cb: (target: unknown) => void): () => void;
  };
  shell: {
    openExternal(url: string): Promise<ShellResult>;
    openSessionFolder(sessionId: string): Promise<ShellResult>;
    openLicenses(): Promise<ShellResult>;
  };
  engine: { state(): Promise<unknown>; onState(cb: (state: unknown) => void): () => void; restart(): Promise<unknown> };
};
type ShellResult = { ok: boolean; error?: { code: string; reason?: string } };
type AuditState = { status: string; activeKeyId?: string; createdAt?: string; keyCount: number };

/** Khoá thử nghiệm đã biết (AC-12-36): bản E2E dùng làm vật liệu khoá đầu tiên. Chỉ test. */
const KNOWN_KEY = '5e'.repeat(16) + 'c0de'.repeat(8);
const KNOWN_FORMS = [KNOWN_KEY, KNOWN_KEY.toUpperCase(), Buffer.from(KNOWN_KEY, 'hex').toString('base64'), Buffer.from(KNOWN_KEY).toString('base64')];
type BridgeWindow = { aidev: Bridge; __offs?: (() => void)[]; __nav?: unknown[] };

let app: ElectronApplication;
let home: string;
/** `CODEX_HOME` trống (T-06-31): Codex chưa đăng nhập → `authStatus` tất định, `debug models` đọc catalog đi kèm, không tốn token. */
let codexHome: string;

const hubStats = () => app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.hubStats());
type HubStats = Awaited<ReturnType<typeof hubStats>>;

/**
 * Mốc hub khi UI thật đã ổn định: UI tự subscribe (`sessions`, `slots`…) lúc nạp, nên test chỉ assert theo chênh lệch.
 * Đứng yên = cùng số liệu qua 3 lần đọc liên tiếp cách nhau 250 ms (tối đa ~15 s).
 */
async function stableHubStats(): Promise<HubStats> {
  let last = await hubStats();
  let same = 0;
  for (let i = 0; i < 60 && same < 2; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const now = await hubStats();
    same = now.engineTopics === last.engineTopics && now.windowSubscriptions === last.windowSubscriptions ? same + 1 : 0;
    last = now;
  }
  return last;
}
const plus = (base: HubStats, engineTopics: number, windowSubscriptions: number): HubStats => ({
  engineTopics: base.engineTopics + engineTopics,
  windowSubscriptions: base.windowSubscriptions + windowSubscriptions,
});
const firstWindow = async (): Promise<Page> => app.firstWindow();

test.beforeAll(async () => {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  // AIDEV_HOME có khoảng trắng; os.tmpdir() trên Windows thường là đường dẫn 8.3.
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e '));
  codexHome = path.join(home, 'codex home');
  fs.mkdirSync(codexHome);
  const codexEnv = { CODEX_HOME: codexHome, OPENAI_API_KEY: '', CODEX_API_KEY: '' };
  app = await electron.launch({ executablePath: EXE, env: { ...process.env, ...codexEnv, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: KNOWN_KEY, AIDEV_E2E_RECORD_REPLIES: '1' } });
  // AC-12-36: ghi lại mọi message main → renderer (webContents.send) suốt phiên test.
  await app.evaluate(({ webContents }) => {
    const g = globalThis as unknown as { __sent?: string[] };
    g.__sent = [];
    const proto = Object.getPrototypeOf(webContents.getAllWebContents()[0] ?? {}) as { send?: (...a: unknown[]) => void } | null;
    const orig = proto?.send;
    if (proto && orig) {
      proto.send = function (this: unknown, ...a: unknown[]) {
        g.__sent?.push(JSON.stringify(a));
        return orig.apply(this, a);
      };
    }
  });
});

test.afterAll(async () => {
  await app?.close();
});

test('T-16-01: cửa sổ chính hiện, nạp renderer qua aidev://app', async () => {
  const win = await firstWindow();
  await expect(win).toHaveTitle('aidev');
  expect(win.url()).toBe('aidev://app/index.html');
  await expect(win.locator('#root')).toBeVisible();
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())))
    .toEqual([true]);
  expect(await app.evaluate(({ app: a }) => a.isPackaged)).toBe(true);
});

/** Ghi vi phạm CSP từ TRƯỚC khi script của trang chạy (kể cả lúc nạp đầu); đọc qua `window.__csp`. */
const CSP_WATCH = () => {
  const w = window as unknown as { __csp?: string[] };
  w.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => w.__csp?.push(`${e.violatedDirective} ${e.blockedURI}`));
};
const cspViolations = (p: Page) => p.evaluate(() => (window as unknown as { __csp?: string[] }).__csp);

test('T-16-18: bản build apps/ui mở màn đầu Sessions dưới CSP header chặt — không vi phạm từ lúc nạp, cả cửa sổ phụ', async () => {
  const win = await firstWindow();
  await win.addInitScript(CSP_WATCH);
  const res = await win.reload();
  const csp = (await res?.headerValue('content-security-policy')) ?? '';
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("style-src 'self'");
  expect(csp).not.toMatch(/unsafe-(inline|eval)|https?:/);
  // Màn đầu (mặc định) là Sessions; CSS của UI đã áp (stylesheet từ aidev://app có luật).
  await expect(win.getByRole('heading', { name: 'Sessions' })).toBeVisible();
  await expect(win.getByRole('button', { name: 'Sessions' })).toHaveAttribute('aria-current', 'page');
  const sheets = await win.evaluate(() => [...document.styleSheets].map((s) => ({ href: s.href, rules: s.cssRules.length })));
  expect(sheets.length).toBeGreaterThan(0);
  for (const s of sheets) {
    expect(s.href ?? '').toMatch(/^aidev:\/\/app\//);
    expect(s.rules).toBeGreaterThan(0);
  }
  expect(await cspViolations(win)).toEqual([]);

  // Cửa sổ phụ dùng cùng bản build và cùng CSP.
  const pagePromise = app.waitForEvent('window');
  await win.evaluate((id) => (window as unknown as BridgeWindow).aidev.window.openSession(id), SESSION_ID);
  const second = await pagePromise;
  await second.addInitScript(CSP_WATCH);
  await second.reload();
  await expect(second.locator('#root')).not.toBeEmpty();
  expect(await cspViolations(second)).toEqual([]);
  await second.close();
});

test('T-16-02: renderer là bản build apps/ui — khung hiện, đi qua mọi màn (chunk lazy), không vi phạm CSP, gọi ping', async () => {
  const win = await firstWindow();
  // Nghe console / lỗi trang từ lần nạp đầu: nạp lại trang sau khi gắn listener.
  const problems: string[] = [];
  win.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  win.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await win.reload();
  await win.evaluate(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const nav = win.getByRole('navigation').first();
  await expect(nav).toBeVisible();
  const buttons = nav.getByRole('button');
  const count = await buttons.count();
  expect(count).toBeGreaterThanOrEqual(7);
  for (let i = 0; i < count; i++) {
    await buttons.nth(i).click();
    await expect(win.getByRole('main')).not.toBeEmpty();
  }
  // Ping từ chính trang UI thật (bridge preload → engine-host).
  expect(await win.evaluate(() => (window as unknown as BridgeWindow).aidev.call('ping', {}))).toEqual({ pong: true, apiVersion: 1 });
  expect(await win.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
  // Mọi tài nguyên tải từ aidev://app (CSP header của main: style-src 'self', không inline).
  const resources = await win.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name));
  expect(resources.length).toBeGreaterThan(0);
  expect(resources.filter((u) => !u.startsWith('aidev://app/'))).toEqual([]);
  expect(problems.filter((p) => /Content Security Policy|Refused to|pageerror/i.test(p))).toEqual([]);
});

test('T-16-02: hardening 01 §6.4 — renderer không có Node, preload chỉ phơi window.aidev tối thiểu, chặn window.open và mạng', async () => {
  const win = await firstWindow();
  expect(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
  expect(await win.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe('undefined');
  expect(await win.evaluate(() => typeof (globalThis as { ipcRenderer?: unknown }).ipcRenderer)).toBe('undefined');
  const shape = await win.evaluate(() => {
    const a = (window as unknown as BridgeWindow).aidev;
    return { keys: Object.keys(a).sort(), dialog: Object.keys(a.dialog), window: Object.keys(a.window).sort(), engine: Object.keys(a.engine).sort() };
  });
  expect(shape).toEqual({
    keys: ['audit', 'call', 'dialog', 'engine', 'shell', 'subscribe', 'window'], dialog: ['pickFolder'],
    window: ['focusMain', 'onChanged', 'onNavigate', 'openProject', 'openSession', 'projectDrafts', 'reload', 'reportDrafts', 'reportRenderError', 'reportRendered'], engine: ['onState', 'restart', 'state'],
  });
  expect(await win.evaluate(() => window.open('https://example.com') === null)).toBe(true);
  expect(await win.evaluate(() => fetch('https://example.com').then(() => 'ok', () => 'blocked'))).toBe('blocked');
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    // `getLastWebPreferences` có lúc chạy nhưng chưa có trong electron.d.ts.
    type WithPrefs = { getLastWebPreferences(): Electron.WebPreferences | null };
    const wc = BrowserWindow.getAllWindows()[0]?.webContents as unknown as WithPrefs | undefined;
    const p = wc?.getLastWebPreferences();
    return { ci: p?.contextIsolation, sandbox: p?.sandbox, node: p?.nodeIntegration };
  });
  expect(prefs).toEqual({ ci: true, sandbox: true, node: false });
});

test('T-16-02: renderer gọi ping qua window.aidev → engine-host trả pong; engine dùng AIDEV_HOME', async () => {
  const win = await firstWindow();
  const t = Date.now();
  const out = await win.evaluate(() => (window as unknown as BridgeWindow).aidev.call('ping', {}));
  test.info().annotations.push({ type: 'timing', description: `ping qua bridge ${Date.now() - t} ms` });
  expect(out).toEqual({ pong: true, apiVersion: 1 });
  const ready = await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.engineReady());
  // T-16-12: main mở / tạo keyring bằng safeStorage rồi gửi kèm init → engine ghi được event.
  expect(ready.audit).toBe('ok');
  expect(await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.aidevHome)).toBe(path.resolve(home));
  expect(fs.existsSync(path.join(home, 'aidev.db'))).toBe(true);
  expect(fs.readdirSync(path.join(home, 'logs')).some((f) => /^main-\d{8}\.log$/.test(f))).toBe(true);
});

test('T-16-02: diagnostics.export ghi versions.app = app.getVersion() (main gửi appVersion trong init), không phải unknown', async () => {
  const win = await firstWindow();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev diag '));
  try {
    const out = (await win.evaluate((targetDir) => (window as unknown as BridgeWindow).aidev.call('diagnostics.export', { targetDir }), dir)) as {
      path: string;
    };
    expect(path.dirname(out.path)).toBe(dir);
    // Đọc zip bằng Node (e2e/unzip.ts) — không phụ thuộc phiên bản PowerShell (Expand-Archive của PS 7 hỏng trên runner CI).
    const manifestRaw = unzip(fs.readFileSync(out.path)).get('manifest.json');
    expect(manifestRaw).toBeDefined();
    const manifest = JSON.parse(manifestRaw?.toString('utf8') ?? '{}') as { versions: Record<string, string> };
    const appVersion = await app.evaluate(({ app: a }) => a.getVersion());
    expect(manifest.versions['app']).toBe(appVersion);
    expect(manifest.versions['app']).not.toBe('unknown');
    // B3 chạy thử Phase 1: version của apps/desktop/package.json đã đặt (không còn mặc định 0.0.0) để gói phân biệt bản build.
    expect(manifest.versions['app']).not.toBe('0.0.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-16-02: lỗi Engine API qua contextBridge là { error: ApiError } (not_found, invalid_input)', async () => {
  const win = await firstWindow();
  const codes = await win.evaluate(async () => {
    const a = (window as unknown as BridgeWindow).aidev;
    const code = (p: Promise<unknown>) =>
      p.then(() => 'ok', (e: unknown) => (e as { error?: { code?: string } }).error?.code ?? 'không có error.code');
    return { unknown: await code(a.call('khong.co', {})), bad: await code(a.call('ping', { x: 1 })) };
  });
  expect(codes).toEqual({ unknown: 'not_found', bad: 'invalid_input' });
});

test('NFR-03: subscribe của renderer gộp theo topic trên MỘT kết nối engine', async () => {
  const win = await firstWindow();
  // Mốc nền: main tự nghe `slots` / `approvals` cho khay (T-16-10), UI nghe sẵn vài topic.
  const base = await stableHubStats();
  await win.evaluate(
    ([a, b]) => {
      const w = window as unknown as BridgeWindow;
      w.__offs = [w.aidev.subscribe(a, () => {}), w.aidev.subscribe(a, () => {}), w.aidev.subscribe(b, () => {})];
    },
    [SESSION_A, SESSION_B] as const,
  );
  // Hai topic mới; SESSION_A nghe hai lần trong cùng cửa sổ vẫn là MỘT đăng ký với hub và MỘT subscribe tới engine.
  await expect.poll(hubStats).toEqual(plus(base, 2, 2));
  // Bỏ một trong hai lượt nghe SESSION_A: cửa sổ vẫn còn nghe → không huỷ với engine.
  await win.evaluate(() => (window as unknown as BridgeWindow).__offs?.[0]?.());
  await win.evaluate(() => (window as unknown as BridgeWindow).aidev.call('ping', {}));
  expect(await hubStats()).toEqual(plus(base, 2, 2));
  await win.evaluate(() => (window as unknown as BridgeWindow).__offs?.forEach((off) => off()));
  await expect.poll(hubStats).toEqual(base);
});

test('Q7: dialog.pickFolder trả đường dẫn đã chọn (có khoảng trắng) hoặc null khi huỷ', async () => {
  const win = await firstWindow();
  const picked = path.join(home, 'repo có dấu');
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, picked);
  expect(await win.evaluate(() => (window as unknown as BridgeWindow).aidev.dialog.pickFolder())).toBe(picked);
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
  });
  expect(await win.evaluate(() => (window as unknown as BridgeWindow).aidev.dialog.pickFolder())).toBeNull();
});

test('T-01-12: shell.openExternal chỉ mở https, openSessionFolder chỉ nhận id session; bản E2E ghi lại, không mở thật', async () => {
  const win = await firstWindow();
  const opened = () => app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.shellOpened());
  const url = 'https://github.com/org/repo/pull/12';
  const open = (u: string) => win.evaluate((x) => (window as unknown as BridgeWindow).aidev.shell.openExternal(x), u);
  const folder = (x: string) => win.evaluate((id) => (window as unknown as BridgeWindow).aidev.shell.openSessionFolder(id), x);
  expect((await open(url)).ok).toBe(true);
  for (const bad of ['http://github.com/', 'file:///C:/Windows', 'javascript:alert(1)', '\\\\server\\share']) {
    expect((await open(bad)).error).toMatchObject({ code: 'invalid_input', reason: 'url_not_allowed' });
  }
  expect((await folder('C:\\Windows')).error).toMatchObject({ code: 'invalid_input', reason: 'session_id' });
  expect((await folder(SESSION_ID)).error).toMatchObject({ code: 'not_found' });
  expect(await opened()).toEqual([{ kind: 'url', target: url }]);
});

test('T-16-59: gói có đủ giấy phép thư viện, Electron, Chromium; openLicenses mở đúng thư mục đó', async () => {
  const resources = path.join(path.dirname(EXE), 'resources');
  expect(checkPackagedLicenses(LICENSES_DIR, resources)).toEqual([]);
  const win = await firstWindow();
  expect((await win.evaluate(() => (window as unknown as BridgeWindow).aidev.shell.openLicenses())).ok).toBe(true);
  const opened = await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.shellOpened());
  expect(opened.at(-1)).toEqual({ kind: 'folder', target: path.join(resources, 'licenses') });
});

test('AC-16-11: "Mở trong cửa sổ mới" → cửa sổ phụ cho session; hai cửa sổ nghe cùng topic dùng MỘT subscribe tới engine', async () => {
  // UI thật tự subscribe (`sessions`, `slots`, `session:<id>` của cửa sổ phụ…): chỉ assert chênh lệch so với mốc.
  // Topic thử là một session KHÁC session của cửa sổ phụ, để UI không tự nghe nó.
  const topic = SESSION_B;
  const main = await firstWindow();
  const base = await stableHubStats();
  await main.evaluate((t) => ((window as unknown as BridgeWindow).__offs = [(window as unknown as BridgeWindow).aidev.subscribe(t, () => {})]), topic);
  await expect.poll(hubStats).toEqual(plus(base, 1, 1));
  const pagePromise = app.waitForEvent('window');
  await main.evaluate((id) => (window as unknown as BridgeWindow).aidev.window.openSession(id), SESSION_ID);
  const second = await pagePromise;
  await second.waitForLoadState('domcontentloaded');
  expect(second.url()).toBe(`aidev://app/index.html?window=session&sessionId=${SESSION_ID}`);
  // Mở lại cùng session → không thêm cửa sổ; id sai → bỏ qua.
  await main.evaluate((id) => (window as unknown as BridgeWindow).aidev.window.openSession(id), SESSION_ID);
  await main.evaluate(() => (window as unknown as BridgeWindow).aidev.window.openSession('../khong-hop-le'));
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(2);
  // Cửa sổ phụ có bridge đầy đủ, gọi engine qua cùng kết nối.
  expect(await second.evaluate(() => (window as unknown as BridgeWindow).aidev.call('ping', {}))).toEqual({ pong: true, apiVersion: 1 });
  // Mốc khi cửa sổ phụ đã nạp xong UI của nó; cửa sổ phụ nghe CÙNG topic → engine không thêm subscribe (NFR-03).
  const withSecond = await stableHubStats();
  await second.evaluate((t) => ((window as unknown as BridgeWindow).__offs = [(window as unknown as BridgeWindow).aidev.subscribe(t, () => {})]), topic);
  await expect.poll(hubStats).toEqual(plus(withSecond, 0, 1));
  // Đóng cửa sổ phụ chỉ đóng nó (R17); mọi đăng ký của nó được bỏ, cửa sổ chính vẫn nghe topic.
  await second.close();
  await expect.poll(hubStats).toEqual(plus(base, 1, 1));
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))).toEqual([true]);
  await main.evaluate(() => (window as unknown as BridgeWindow).__offs?.forEach((off) => off()));
  await expect.poll(hubStats).toEqual(base);
});

test('AC-16-11: cửa sổ phụ gọi focusMain → cửa sổ chính hiện lại và nhận điều hướng; target sai bị bỏ qua (F16 R7/R8)', async () => {
  const main = await firstWindow();
  await main.evaluate(() => {
    const w = window as unknown as BridgeWindow;
    w.__nav = [];
    w.__offs = [w.aidev.window.onNavigate((t) => w.__nav?.push(t))];
  });
  const pagePromise = app.waitForEvent('window');
  await main.evaluate((id) => (window as unknown as BridgeWindow).aidev.window.openSession(id), SESSION_ID);
  const second = await pagePromise;
  await second.waitForLoadState('domcontentloaded');
  // Cửa sổ chính bị thu nhỏ (giống người dùng làm việc ở cửa sổ phụ).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('window=session'))?.minimize());
  await second.evaluate(() => (window as unknown as BridgeWindow).aidev.window.focusMain({ screen: '../x' }));
  const target = { screen: 'sessions', location: SESSION_ID };
  await second.evaluate((t) => (window as unknown as BridgeWindow).aidev.window.focusMain(t), target);
  await expect.poll(() => main.evaluate(() => (window as unknown as BridgeWindow).__nav)).toEqual([target]);
  const state = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('window=session'));
    return { visible: w?.isVisible(), minimized: w?.isMinimized() };
  });
  expect(state).toEqual({ visible: true, minimized: false });
  // Cửa sổ phụ không nhận điều hướng (chỉ gửi tới cửa sổ chính).
  expect(await second.evaluate(() => (window as unknown as BridgeWindow).__nav)).toBeUndefined();
  await second.close();
  await main.evaluate(() => (window as unknown as BridgeWindow).__offs?.forEach((off) => off()));
});

test('T-16-12: keyring audit-keys.json tạo lần đầu bằng safeStorage — không có khoá rõ trên đĩa', async () => {
  const file = path.join(home, 'audit-keys.json');
  expect(fs.existsSync(file)).toBe(true);
  const text = fs.readFileSync(file, 'utf8');
  const parsed = JSON.parse(text) as { version: number; activeKeyId: string; keys: { id: string; blob: string }[] };
  expect(parsed.version).toBe(1);
  expect(parsed.keys).toHaveLength(1);
  expect(Buffer.from(parsed.keys[0]?.blob ?? '', 'base64').subarray(0, 3).toString()).toBe('v10');
  for (const form of KNOWN_FORMS) expect(text).not.toContain(form);
});

test('AC-12-35: audit.rotateKey → mã khoá mới, keyCount tăng 1; engine vẫn ghi được event', async () => {
  const win = await firstWindow();
  const before = await win.evaluate(() => (window as unknown as BridgeWindow).aidev.audit.state());
  expect(before).toMatchObject({ status: 'ok', keyCount: 1 });
  const after = await win.evaluate(() => (window as unknown as BridgeWindow).aidev.audit.rotateKey());
  expect(after.status).toBe('ok');
  expect(after.keyCount).toBe(before.keyCount + 1);
  expect(after.activeKeyId).not.toBe(before.activeKeyId);
  expect(await win.evaluate(() => (window as unknown as BridgeWindow).aidev.audit.state())).toEqual(after);
  expect(await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.engineState())).toBe('ready');
  // AC-12-42: lý do là văn bản tự do qua bridge; rỗng sau trim / > 500 → invalid_input. resetKey chỉ hợp lệ khi
  // active_key_lost → lý do hợp lệ ở trạng thái ok bị conflict.
  const resets = await win.evaluate(async (long) => {
    const a = (window as unknown as BridgeWindow).aidev.audit;
    const code = (p: Promise<unknown>) =>
      p.then(() => 'ok', (e: unknown) => {
        const err = (e as { error?: { code?: string; reason?: string } }).error;
        return `${err?.code}${err?.reason ? `/${err.reason}` : ''}`;
      });
    return [await code(a.resetKey('   ')), await code(a.resetKey(long)), await code(a.resetKey('Cài lại máy — tôi đồng ý tạo khoá mới'))];
  }, 'x'.repeat(501));
  expect(resets).toEqual(['invalid_input/reset_reason', 'invalid_input/reset_reason', 'conflict/audit_state']);
});

test('AC-12-36: khoá thử nghiệm đã biết không xuất hiện trong state() và mọi message main → renderer (tin đẩy, tin trả lời lệnh)', async () => {
  const win = await firstWindow();
  const state = await win.evaluate(() => (window as unknown as BridgeWindow).aidev.audit.state());
  expect(Object.keys(state).sort()).toEqual(['activeKeyId', 'createdAt', 'keyCount', 'status']);
  const captured = () => app.evaluate(() => (globalThis as unknown as { __sent?: string[] }).__sent ?? []);
  const replies = () => app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.replies());
  // Không bắt được loại tin nào thì phép quét dưới đây luôn xanh cho loại đó, dù khoá có lọt ra hay không.
  await expect.poll(async () => (await captured()).length, { message: 'phải bắt được ít nhất một tin main đẩy sang renderer' }).toBeGreaterThan(0);
  const channels = async () => new Set((await replies()).map((r) => r.slice(0, r.indexOf(' '))));
  await expect.poll(async () => (await channels()).has('aidev:call'), { message: 'phải bắt được tin trả lời lệnh gọi engine' }).toBe(true);
  expect(await channels(), 'phải bắt được tin trả lời của bridge khoá audit').toContain('aidev:audit.state');
  const seen = [JSON.stringify(state), ...(await captured()), ...(await replies())].join('\n');
  for (const form of KNOWN_FORMS) expect(seen).not.toContain(form);
  // Log kỹ thuật của main cũng không chứa khoá.
  const logs = fs.readdirSync(path.join(home, 'logs')).map((f) => fs.readFileSync(path.join(home, 'logs', f), 'utf8')).join('\n');
  for (const form of KNOWN_FORMS) expect(logs).not.toContain(form);
  expect(logs).toContain('"audit:keyring"');
});

test('T-16-01: ADR-001 — vendor có claude.exe và codex (T-06-31), claude.exe chạy được', () => {
  const vendor = path.join(path.dirname(EXE), 'resources', 'app.asar.unpacked', 'out', 'vendor');
  expect(fs.readdirSync(vendor)).toEqual(['claude', 'codex']);
  const version = execFileSync(path.join(vendor, 'claude', 'claude.exe'), ['--version'], { encoding: 'utf8', timeout: 60_000 });
  expect(version).toMatch(/\d+\.\d+\.\d+/);
});

test('T-06-31: AC-06-12 — vendor Codex đủ file (bỏ voice), codex.exe chạy; authStatus / listModels của provider Codex qua engine, không tốn token', async () => {
  const resources = path.join(path.dirname(EXE), 'resources');
  const check = checkPackagedCodex(devCodexVendorDir(providerCodexPackageJson(path.resolve(ROOT, '..', '..'))), resources);
  test.info().annotations.push({ type: 'codex vendor', description: `${check.packaged.length} file` });
  expect(check.problems).toEqual([]);
  // Cùng file engine-host truyền làm codexPathOverride (CODEX_EXE_PACKAGED).
  const exe = path.join(resources, 'app.asar.unpacked', CODEX_EXE_REL);
  expect(execFileSync(exe, ['--version'], { encoding: 'utf8', timeout: 60_000 })).toMatch(/\d+\.\d+\.\d+/);
  const env = { ...process.env, CODEX_HOME: codexHome, OPENAI_API_KEY: '', CODEX_API_KEY: '' };
  const catalog = JSON.parse(execFileSync(exe, ['debug', 'models'], { encoding: 'utf8', env, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 })) as {
    models: { slug: string; visibility?: string; supported_in_api?: boolean }[];
  };
  const visible = catalog.models.filter((m) => m.visibility !== 'hide' && m.supported_in_api !== false).map((m) => m.slug);
  expect(visible.length).toBeGreaterThan(0);

  const win = await firstWindow();
  const readCodex = async () => {
    const out = (await win.evaluate(() => (window as unknown as BridgeWindow).aidev.call('providers.status', {}))) as {
      items: { manifest: { id: string }; auth: { state: string }; models: { id: string }[]; modelsError: string | null; modelsPending?: true }[];
    };
    return out.items.find((i) => i.manifest.id === 'codex');
  };
  // Lần đầu engine trả lời ngay kèm `modelsPending`, danh sách đọc ở phía sau (F12 R6).
  await expect.poll(async () => (await readCodex())?.modelsPending ?? false, { timeout: 60_000 }).toBe(false);
  const codex = await readCodex();
  expect(codex?.auth.state).toBe('missing');
  expect(codex?.modelsError).toBeNull();
  // Đúng catalog của codex.exe đóng gói (danh sách tĩnh dự phòng chỉ có 3 model) → listModels đã spawn được file vendor.
  expect(codex?.models.map((m) => m.id)).toEqual(visible);
  // Không lượt nào: Codex không ghi phiên vào CODEX_HOME.
  expect(fs.existsSync(path.join(codexHome, 'sessions'))).toBe(false);
});

test('T-16-02: ADR-005 — better-sqlite3 chỉ có prebuild win32-x64 ngoài asar', () => {
  const prebuilds = path.join(path.dirname(EXE), 'resources', 'app.asar.unpacked', 'out', 'node_modules', 'better-sqlite3', 'prebuilds');
  expect(fs.readdirSync(prebuilds)).toEqual(['win32-x64.node']);
});

test('T-16-01: workflows/ của repo đóng vào <resources>/workflows (extraResources), mọi *.yaml giống byte', () => {
  const wf = checkPackagedWorkflows(path.resolve(ROOT, '..', '..', 'workflows'), path.join(path.dirname(EXE), 'resources'));
  test.info().annotations.push({ type: 'workflows', description: wf.packaged.join(', ') || '(chưa có YAML)' });
  expect(wf.problems).toEqual([]);
});
