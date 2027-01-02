/// <reference lib="dom" />
// T-16-10 trên bản đóng gói E2E: đóng cửa sổ chính → khay khi còn session chạy (AC-16-12, phần desktop), không còn →
// thoát (R17); menu khay › Thoát hỏi Dừng ở ranh giới bước / Thoát ngay / Huỷ (R18); `session-end` của Windows thoát không hỏi (AC-16-16).
// Các test T-16-10 / T-16-25 / AC-16-16 giả lập số session qua móc `simulateSlots` (cùng đường với push `slots`).
// T-16-29 (cuối file): session thật — engine thật, provider giả, check giả chạy lâu — cho AC-16-13 và AC-16-14.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { call, cleanupTmp, launch as launchPackaged, prepare, reopen, repoWithRemote, stepItems, stepStates, tmp } from './packaged.ts';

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

test('AC-12-43: còn bản nháp chưa lưu → Thoát thì hỏi; Ở lại → app không thoát, bản nháp còn; Bỏ thay đổi → app thoát', async () => {
  const home = tmp('aidev life nháp ');
  const { app, win } = await launchPackaged({ AIDEV_HOME: home });
  try {
    await call(win, 'settings.update', { general: { language: 'vi' } });
    await reopen(win, 'vi');
    const answer = (r: number) =>
      app.evaluate(({ dialog }, response) => {
        const g = globalThis as unknown as { __boxes?: string[][] };
        dialog.showMessageBox = (async (...args: unknown[]) => {
          (g.__boxes ??= []).push((args.at(-1) as { buttons: string[] }).buttons);
          return { response, checkboxChecked: false };
        }) as typeof dialog.showMessageBox;
      }, r);
    // Bấm icon, không dùng phím: phím gõ trước khi khung dựng xong thì mất.
    await win.locator('.shell-iconbar-button[data-screen="settings"]').click();
    await win.getByRole('button', { name: 'Giới hạn' }).click();
    const field = win.getByLabel('Số session chạy cùng lúc');
    const typed = (await field.inputValue()) === '2' ? '3' : '2';
    await field.fill(typed);
    // Cùng một kênh IPC, đúng thứ tự: `ping` trả lời thì main đã nhận số bản nháp.
    await call(win, 'ping', {});
    await answer(1);
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayQuit());
    expect(await app.evaluate(() => (globalThis as unknown as { __boxes?: string[][] }).__boxes)).toEqual([['Bỏ thay đổi', 'Ở lại']]);
    expect(quitReasons(home)).toEqual([]);
    await win.keyboard.press('Control+5');
    await win.keyboard.press('Control+Comma');
    await expect(field).toHaveValue(typed);
    await answer(0);
    const done = exited(app);
    await app.evaluate(() => void (globalThis as unknown as G).__aidevE2E.trayQuit());
    await done;
    expect(quitReasons(home)).toEqual(['idle']);
  } finally {
    await app.close().catch(() => undefined);
  }
});

// ---- T-16-29: session thật (engine thật + git thật, workflow `implement`, provider giả theo kịch bản) ----
// Bước đang chạy lúc thoát là check `unit` (bước `test`): script node trong repo đẻ một tiến trình con, ghi
// "<pid script> <pid con>" ra file rồi chờ tới khi file "cổng" xuất hiện (test mở cổng = bước kết thúc). Provider giả
// trả lời ngay, nên "bước hiện tại" có thời lượng do test điều khiển, không đoán bằng thời gian.

const FAKE_SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: sửa a.ts"
  code:
    - text: "E2E đã sửa a.ts"
      files:
        a.ts: "export const a = 2;\\n"
`;

const gateScript = (cfg: string): string => `import { spawn } from 'node:child_process';
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(cfg)}, 'utf8'));
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.appendFileSync(cfg.pids, process.pid + ' ' + child.pid + '\\n');
const timer = setInterval(() => {
  if (!fs.existsSync(cfg.gate)) return;
  clearInterval(timer);
  child.kill();
  process.exit(0);
}, 100);
`;

interface Rig {
  repo: string;
  home: string;
  env: Record<string, string>;
  /** Mở cổng: lần chạy check đang chờ (và mọi lần sau) kết thúc đạt. */
  openGate(): void;
  /** Mỗi lần chạy check một phần tử: [pid script, pid con]. */
  runs(): number[][];
}

function rig(prefix: string): Rig {
  const ctl = tmp(`${prefix} ctl `);
  const gate = path.join(ctl, 'cổng mở');
  const pids = path.join(ctl, 'pids.txt');
  const cfg = path.join(ctl, 'gate.json');
  fs.writeFileSync(cfg, JSON.stringify({ gate, pids }));
  const script = path.join(ctl, 'kịch bản.yaml');
  fs.writeFileSync(script, FAKE_SCRIPT);
  const home = tmp(`${prefix} home `);
  const { repo } = repoWithRemote(`${prefix} `, {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "node scripts/gate.mjs", timeout: 300 }\n',
    'scripts/gate.mjs': gateScript(cfg),
    'a.ts': 'export const a = 1;\n',
  });
  return {
    repo, home,
    env: { AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: script },
    openGate: () => fs.writeFileSync(gate, ''),
    runs: () => (fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => l.split(' ').map(Number)) : []),
  };
}

const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

type Detail = { state: string; stateReason: string | null; resumable: boolean; currentStepId: string | null; pauseReason?: string | null; waitingFor?: string | null };
const detail = (win: Page, sessionId: string): Promise<Detail> => call<Detail>(win, 'session.get', { sessionId });
const createImplement = async (win: Page, projectId: string, title: string): Promise<string> =>
  (await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'implement', projectId, request: `E2E thoát app: ${title}`, title })).session.id;
const hooks = (app: ElectronApplication) => ({
  quit: () => app.evaluate(() => void (globalThis as unknown as G).__aidevE2E.trayQuit()),
  waitingSteps: () => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.quitWaitingSteps()),
});
const banner = (win: Page) => win.getByRole('region', { name: 'Session dừng khi thoát app' });

test.afterAll(cleanupTmp);

test('T-16-29, AC-16-13: 2 session running → Thoát › Dừng ở ranh giới bước → paused sau bước hiện tại, app thoát; mở lại → banner "Tiếp tục tất cả"', async () => {
  test.setTimeout(360_000);
  const r = rig('aidev life pause');
  let { app, win } = await launchPackaged(r.env);
  const ids: string[] = [];
  try {
    const projectId = await prepare(win, r.repo, ['planner', 'implementer']);
    ids.push(await createImplement(win, projectId, 'Phiên A'), await createImplement(win, projectId, 'Phiên B'));
    // Cả hai tới bước `test` và check đang chạy (đang chờ cổng).
    await expect.poll(() => r.runs().length, { timeout: 120_000 }).toBe(2);
    for (const id of ids) expect((await stepStates(win, id))['test']).toBe('running');

    await stubPause(app);
    const done = exited(app);
    await hooks(app).quit();
    // Hộp chờ "Đang chờ 2 bước kết thúc…"; session vẫn `running`, check không bị huỷ, app chưa thoát.
    await expect.poll(hooks(app).waitingSteps).toBe(2);
    expect(confirms(r.home)).toEqual(['pause_then_quit']);
    for (const id of ids) {
      expect((await detail(win, id)).state).toBe('running');
      expect((await stepStates(win, id))['test']).toBe('running');
    }
    expect(quitReasons(r.home)).toEqual([]);
    // Bước hiện tại kết thúc → mỗi session `paused` ở ranh giới bước → app tự thoát.
    r.openGate();
    await done;
  } finally {
    await app.close().catch(() => undefined);
  }
  expect(quitReasons(r.home)).toEqual(['paused']);
  expect(mainLog(r.home).some((e) => e.event === 'engine:stopped')).toBe(true);
  expect(r.runs()).toHaveLength(2);

  ({ app, win } = await launchPackaged(r.env));
  try {
    for (const id of ids) {
      expect(await detail(win, id)).toMatchObject({ state: 'paused', pauseReason: 'app_quit' });
      // Dừng SAU bước hiện tại: `test` đạt, bước kế (`approve`) chưa chạy.
      expect(await stepStates(win, id)).toMatchObject({ code: 'passed', commit: 'passed', test: 'passed' });
      expect((await stepStates(win, id))['approve']).not.toBe('running');
    }
    const b = banner(win);
    await expect(b).toBeVisible({ timeout: 30_000 });
    await expect(b).toContainText('2 session tạm dừng khi thoát app');
    await b.getByRole('button', { name: 'Tiếp tục tất cả' }).click();
    // Tiếp tục từ bước kế: tới thẻ duyệt, không chạy lại check.
    for (const id of ids) {
      await expect.poll(async () => (await detail(win, id)).state, { timeout: 60_000 }).toBe('waiting');
      expect(await detail(win, id)).toMatchObject({ waitingFor: 'approval', currentStepId: 'approve' });
    }
    expect(r.runs()).toHaveLength(2);
    await expect(b).toBeHidden();
  } finally {
    await app.close();
  }
});

test('T-16-29, AC-16-14: check đang chạy → Thoát ngay → app thoát ≤ 10 s, không còn tiến trình con; mở lại → interrupted, "Chạy tiếp tất cả" chạy lại bước dở', async () => {
  test.setTimeout(360_000);
  const r = rig('aidev life kill');
  let { app, win } = await launchPackaged(r.env);
  let sessionId = '';
  let started!: number;
  try {
    const projectId = await prepare(win, r.repo, ['planner', 'implementer']);
    sessionId = await createImplement(win, projectId, 'Phiên check lâu');
    await expect.poll(() => r.runs().length, { timeout: 120_000 }).toBe(1);
    expect((await stepStates(win, sessionId))['test']).toBe('running');

    await stubDialog(app, 1);
    const done = exited(app);
    started = Date.now();
    await hooks(app).quit();
    await done;
  } finally {
    await app.close().catch(() => undefined);
  }
  expect(Date.now() - started).toBeLessThanOrEqual(10_000);
  expect(confirms(r.home)).toEqual(['quit_now']);
  expect(quitReasons(r.home)).toEqual(['quit_now']);
  // Không còn tiến trình con: script check, tiến trình con của nó và process engine đều đã chết (trong hạn 10 s).
  const enginePid = mainLog(r.home).find((e) => e.event === 'engine:ready')?.data['pid'];
  expect(typeof enginePid).toBe('number');
  const pids = [...(r.runs()[0] ?? []), enginePid as number];
  expect(pids).toHaveLength(3);
  await expect.poll(() => pids.filter(alive), { timeout: Math.max(1_000, 10_000 - (Date.now() - started)) }).toEqual([]);
  expect(Date.now() - started).toBeLessThanOrEqual(10_000);

  ({ app, win } = await launchPackaged(r.env));
  try {
    expect(await detail(win, sessionId)).toMatchObject({ state: 'failed', stateReason: 'interrupted', resumable: true, currentStepId: 'test' });
    const b = banner(win);
    await expect(b).toBeVisible({ timeout: 30_000 });
    await expect(b).toContainText('1 session bị gián đoạn');
    r.openGate();
    await b.getByRole('button', { name: 'Chạy tiếp tất cả' }).click();
    // Chạy lại từ đầu bước `test` (check chạy lần 2), không chạy lại `code`; check đạt → tới thẻ duyệt.
    await expect.poll(async () => (await detail(win, sessionId)).state, { timeout: 60_000 }).toBe('waiting');
    expect(await detail(win, sessionId)).toMatchObject({ waitingFor: 'approval', currentStepId: 'approve' });
    expect(r.runs()).toHaveLength(2);
    expect(await stepStates(win, sessionId)).toMatchObject({ code: 'passed', commit: 'passed', test: 'passed' });
    expect((await stepItems(win, sessionId)).find((s) => s.stepId === 'code')?.attempts).toBe(1);
    await expect(b).toBeHidden();
  } finally {
    await app.close();
  }
});
