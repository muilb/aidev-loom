/// <reference lib="dom" />
// T-16-10 trên bản đóng gói E2E: đóng cửa sổ chính → khay khi còn session chạy (AC-16-12, phần desktop), không còn →
// thoát (R17); menu khay › Thoát hỏi Dừng ở ranh giới bước / Thoát ngay / Huỷ (R18); `session-end` của Windows thoát không hỏi (AC-16-16).
// Phase 1 chưa có session chạy thật trong E2E: số session đi qua móc `simulateSlots` (cùng đường với push `slots`).
// Phần "session vẫn running / interrupted khi mở lại" cần engine T-04-13 + provider giả — làm ở E2E làn 2 (T-16-14).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');

type Hooks = {
  engineReady(): Promise<unknown>;
  engineState(): string;
  simulateSlots(running: number, queued: number): number;
  slotsPushes(): number;
  trayVisible(): boolean;
  trayStatus(): { text: string; at: number } | null;
  simulateApprovals(pending: number): number;
  overlay(): { count: number; text: string; description: string } | null;
  trayClick(): void;
  trayQuit(): Promise<void>;
  quitWaitingSteps(): number | null;
};
type G = { __aidevE2E: Hooks };

async function launch(): Promise<{ app: ElectronApplication; home: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e life '));
  const app = await electron.launch({ executablePath: EXE, env: { ...process.env, AIDEV_HOME: home } });
  await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineReady());
  return { app, home };
}

/** Thay hộp thoại xác nhận bằng câu trả lời cố định (0 = Dừng ở ranh giới bước, 1 = Thoát ngay, 2 = Huỷ). */
async function stubDialog(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, r) => {
    dialog.showMessageBox = (async () => ({ response: r, checkboxChecked: false })) as typeof dialog.showMessageBox;
  }, response);
}

/** Log JSON của main: mỗi dòng một `{ event, data }` (đọc được cả sau khi app thoát). */
function mainLog(home: string): { event: string; data: Record<string, unknown> }[] {
  const dir = path.join(home, 'logs');
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('main-'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean))
    .map((l) => JSON.parse(l) as { event: string; data: Record<string, unknown> });
}
const confirms = (home: string) => mainLog(home).filter((e) => e.event === 'lifecycle:confirm').map((e) => e.data['choice']);
const quitReasons = (home: string) => mainLog(home).filter((e) => e.event === 'lifecycle:quit').map((e) => e.data['reason']);

// Mỗi test tự khởi động app (khởi động exe dưới Playwright mất tới ~30 s trên máy dev).
test.describe.configure({ timeout: 180_000 });

const visible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
const closeMain = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]?.close());
const exited = (app: ElectronApplication) => new Promise<void>((resolve) => app.process().once('exit', () => resolve()));
/** Chờ push `slots` đầu của engine (trạng thái rỗng) rồi mới giả lập, để push đầu không ghi đè số giả lập. */
const slots = async (app: ElectronApplication, running: number, queued: number): Promise<number> => {
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes())).toBeGreaterThan(0);
  return app.evaluate((_e, [r, q]) => (globalThis as unknown as G).__aidevE2E.simulateSlots(r, q), [running, queued] as const);
};

const trayText = async (app: ElectronApplication) => (await trayStatus(app))?.text;
const trayStatus = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayStatus());

test('AC-16-12: còn session running → đóng cửa sổ chính thu xuống khay, engine chạy tiếp; bấm icon khay mở lại', async () => {
  const { app } = await launch();
  try {
    await slots(app, 1, 0);
    // Cửa sổ chính tạo với `show: false`, chỉ hiện ở `ready-to-show`; engine có thể sẵn sàng trước renderer. Đóng cửa sổ
    // chưa hiện thì `visible` là [false] ngay, trước khi main hỏi xong `settings.get` và tạo khay → chờ cửa sổ hiện đã.
    await expect.poll(() => visible(app), { timeout: 60_000 }).toEqual([true]);
    await closeMain(app);
    await expect.poll(() => visible(app)).toEqual([false]);
    expect(await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayVisible())).toBe(true);
    expect(await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineState())).toBe('ready');
    // R17: tooltip = dòng đầu menu "aidev — N đang chạy · M đang chờ" (VI hoặc JA theo Settings), không badge.
    expect(await trayText(app)).toMatch(/^aidev — (1 đang chạy · 0 đang chờ|実行中 1 件 · 待機中 0 件)$/);
    // Session kết thúc → khay cập nhật trong ≤ 1 s (gộp tối đa 1 lần/giây), đo bằng đồng hồ của main.
    const changedAt = await slots(app, 0, 1);
    await expect.poll(() => trayText(app)).toMatch(/^aidev — (0 đang chạy · 1 đang chờ|実行中 0 件 · 待機中 1 件)$/);
    expect(((await trayStatus(app))?.at ?? Infinity) - changedAt).toBeLessThanOrEqual(1_000);
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayClick());
    await expect.poll(() => visible(app)).toEqual([true]);
    expect(await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayVisible())).toBe(false);
  } finally {
    await app.close();
  }
});

test('AC-16-04: overlay taskbar cùng số Cần bạn, số 0 thì bỏ; ẩn xuống khay rồi mở lại thì đặt lại', async () => {
  const { app } = await launch();
  const overlay = () => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.overlay());
  const approvals = (n: number) => app.evaluate((_e, x) => (globalThis as unknown as G).__aidevE2E.simulateApprovals(x), n);
  try {
    await slots(app, 1, 0);
    await expect.poll(() => visible(app), { timeout: 60_000 }).toEqual([true]);
    expect(await overlay()).toBeNull();
    // Ghi lại lệnh gọi thật tới Electron (vẫn gọi hàm gốc) để biết cửa sổ hiện lại có được đặt overlay hay không.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('thiếu cửa sổ chính');
      const calls: (string | null)[] = [];
      const real = win.setOverlayIcon.bind(win);
      win.setOverlayIcon = (img, desc) => (calls.push(img ? desc : null), real(img, desc));
      (globalThis as Record<string, unknown>)['overlayCalls'] = calls;
    });
    const calls = () => app.evaluate(() => (globalThis as unknown as { overlayCalls: (string | null)[] }).overlayCalls.splice(0));
    await approvals(3);
    await expect.poll(async () => (await overlay())?.text, { timeout: 2_000 }).toBe('3');
    expect((await overlay())?.description).toMatch(/^(Cần bạn, 3 việc đang chờ|要対応、対応待ち 3 件)$/);
    await closeMain(app);
    await expect.poll(() => visible(app)).toEqual([false]);
    await calls();
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayClick());
    await expect.poll(async () => (await calls()).at(-1) ?? '').toMatch(/3/);
    await approvals(0);
    await expect.poll(overlay, { timeout: 2_000 }).toBeNull();
    await expect.poll(async () => (await calls()).at(-1)).toBeNull();
  } finally {
    await app.close();
  }
});

test('T-16-10: menu khay › Thoát khi còn session → hỏi; Huỷ giữ app; Thoát ngay → app thoát gọn', async () => {
  const { app, home } = await launch();
  await slots(app, 1, 1);
  await stubDialog(app, 2);
  await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayQuit());
  expect(confirms(home)).toEqual(['cancel']);
  expect(await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineState())).toBe('ready');
  await stubDialog(app, 1);
  const done = exited(app);
  await app.evaluate(() => void (globalThis as unknown as G).__aidevE2E.trayQuit());
  await done;
  expect(confirms(home)).toEqual(['cancel', 'quit_now']);
  expect(quitReasons(home)).toEqual(['quit_now']);
  expect(mainLog(home).some((e) => e.event === 'engine:stopped')).toBe(true);
});

/** Hộp xác nhận trả "Dừng ở ranh giới bước"; hộp chờ (có `signal`) đứng yên tới khi main đóng nó, hoặc trả `waiting`. */
async function stubPause(app: ElectronApplication, waiting?: number): Promise<void> {
  await app.evaluate(({ dialog }, w) => {
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const { signal } = args.at(-1) as { signal?: AbortSignal };
      if (!signal) return { response: 0, checkboxChecked: false };
      if (w === undefined) await new Promise<void>((r) => signal.addEventListener('abort', () => r()));
      return { response: w ?? 1, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, waiting);
}

test('T-16-25: Thoát › Dừng ở ranh giới bước → chờ tới khi push slots báo hết bước rồi app thoát gọn', async () => {
  const { app, home } = await launch();
  await slots(app, 2, 0);
  await stubPause(app);
  const done = exited(app);
  await app.evaluate(() => void (globalThis as unknown as G).__aidevE2E.trayQuit());
  const waitingSteps = () => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.quitWaitingSteps());
  await expect.poll(waitingSteps).toBe(2);
  await slots(app, 1, 0);
  expect(await waitingSteps()).toBe(1);
  expect(quitReasons(home)).toEqual([]);
  // App có thể thoát trước khi lệnh evaluate kịp trả lời.
  await slots(app, 0, 0).catch(() => undefined);
  await done;
  expect(confirms(home)).toEqual(['pause_then_quit']);
  expect(quitReasons(home)).toEqual(['paused']);
  expect(mainLog(home).some((e) => e.event === 'engine:stopped')).toBe(true);
});

test('T-16-25: đang chờ hết bước vẫn Thoát ngay được', async () => {
  const { app, home } = await launch();
  await slots(app, 1, 0);
  await stubPause(app, 0);
  const done = exited(app);
  await app.evaluate(() => void (globalThis as unknown as G).__aidevE2E.trayQuit());
  await done;
  expect(confirms(home)).toEqual(['pause_then_quit']);
  expect(quitReasons(home)).toEqual(['quit_now']);
});

test('AC-16-16: session-end của Windows khi có session running → thoát, không hiện hộp xác nhận', async () => {
  const { app, home } = await launch();
  await slots(app, 2, 0);
  await stubDialog(app, 2);
  const done = exited(app);
  await app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]?.emit('session-end', {}));
  await done;
  expect(confirms(home)).toEqual([]);
  expect(quitReasons(home)).toEqual(['session_end']);
  expect(mainLog(home).some((e) => e.event === 'engine:stopped')).toBe(true);
});

test('T-16-10 (R17): không còn session running / queued → đóng cửa sổ chính thoát app', async () => {
  const { app, home } = await launch();
  await stubDialog(app, 2);
  const done = exited(app);
  await closeMain(app);
  await done;
  expect(confirms(home)).toEqual([]);
  expect(quitReasons(home)).toEqual(['window_closed_idle']);
});
