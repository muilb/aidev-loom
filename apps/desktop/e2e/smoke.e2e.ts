/// <reference lib="dom" />
// Smoke bản đóng gói E2E (ADR-008) bằng Playwright `_electron`: cửa sổ hiện, renderer đã hardening (01 §6.4),
// bridge `window.aidev` (T-16-02) gọi engine-host trong utilityProcess, một kết nối subscribe (NFR-03),
// claude.exe (ADR-001) và better-sqlite3 (ADR-005) nằm trong app.asar.unpacked.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { checkPackagedWorkflows } from '../scripts/package-check.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNPACKED = path.join(ROOT, 'release', 'e2e', 'win-unpacked');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(UNPACKED, 'aidev.exe');
const SESSION_A = 'session:01J0000000000000000000000A';
const SESSION_B = 'session:01J0000000000000000000000B';

/** Móc main chỉ có ở bản E2E (`__AIDEV_E2E__`, src/main/e2e-hooks.ts). Hàm evaluate chạy trong main. */
type HookGlobal = {
  __aidevE2E: {
    aidevHome: string;
    engineReady(): Promise<{ pid: number; startupMs: number; audit: string }>;
    engineState(): string;
    hubStats(): { engineTopics: number; windowSubscriptions: number };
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
};
type AuditState = { status: string; activeKeyId?: string; createdAt?: string; keyCount: number };

/** Khoá thử nghiệm đã biết (AC-12-36): bản E2E dùng làm vật liệu khoá đầu tiên. Chỉ test. */
const KNOWN_KEY = '5e'.repeat(16) + 'c0de'.repeat(8);
const KNOWN_FORMS = [KNOWN_KEY, KNOWN_KEY.toUpperCase(), Buffer.from(KNOWN_KEY, 'hex').toString('base64'), Buffer.from(KNOWN_KEY).toString('base64')];
type BridgeWindow = { aidev: Bridge; __offs?: (() => void)[] };

let app: ElectronApplication;
let home: string;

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
  app = await electron.launch({ executablePath: EXE, env: { ...process.env, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: KNOWN_KEY } });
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
    return { keys: Object.keys(a).sort(), dialog: Object.keys(a.dialog) };
  });
  expect(shape).toEqual({ keys: ['audit', 'call', 'dialog', 'subscribe'], dialog: ['pickFolder'] });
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
  expect(ready.audit).toBe('ready');
  expect(await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.aidevHome)).toBe(path.resolve(home));
  expect(fs.existsSync(path.join(home, 'aidev.db'))).toBe(true);
  expect(fs.readdirSync(path.join(home, 'logs')).some((f) => /^main-\d{8}\.log$/.test(f))).toBe(true);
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
  // resetKey chỉ hợp lệ khi active_key_lost.
  const reset = await win.evaluate(() =>
    (window as unknown as BridgeWindow).aidev.audit.resetKey('user_confirmed').then(
      () => 'ok',
      (e: unknown) => (e as { error?: { code?: string } }).error?.code,
    ));
  expect(reset).toBe('conflict');
});

test('AC-12-36: khoá thử nghiệm đã biết không xuất hiện trong state() và mọi message main → renderer', async () => {
  const win = await firstWindow();
  const state = await win.evaluate(() => (window as unknown as BridgeWindow).aidev.audit.state());
  expect(Object.keys(state).sort()).toEqual(['activeKeyId', 'createdAt', 'keyCount', 'status']);
  const sent = await app.evaluate(() => (globalThis as unknown as { __sent?: string[] }).__sent ?? []);
  const seen = JSON.stringify(state) + sent.join('\n');
  for (const form of KNOWN_FORMS) expect(seen).not.toContain(form);
  // Log kỹ thuật của main cũng không chứa khoá.
  const logs = fs.readdirSync(path.join(home, 'logs')).map((f) => fs.readFileSync(path.join(home, 'logs', f), 'utf8')).join('\n');
  for (const form of KNOWN_FORMS) expect(logs).not.toContain(form);
  expect(logs).toContain('"audit:keyring"');
});

test('T-16-01: ADR-001 — chỉ claude.exe trong vendor (Phase 1), chạy được', () => {
  const vendor = path.join(path.dirname(EXE), 'resources', 'app.asar.unpacked', 'out', 'vendor');
  expect(fs.readdirSync(vendor)).toEqual(['claude']);
  const version = execFileSync(path.join(vendor, 'claude', 'claude.exe'), ['--version'], { encoding: 'utf8', timeout: 60_000 });
  expect(version).toMatch(/\d+\.\d+\.\d+/);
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
