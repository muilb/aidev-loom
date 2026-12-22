/// <reference lib="dom" />
// M2 (README Phase 1 §4): UI trên engine thật, bản đóng gói E2E, provider giả (`__AIDEV_E2E__`, kịch bản mặc định
// `echoScript` → "fake: <tin nhắn>"). Bước đệm cho T-16-14 (làn 2), không phải T-16-14.
// Mọi thao tác đi qua UI + kênh thật (`window.aidev` → main → engine-host); không mock bridge, không engine giả.
// Bản E2E đăng ký cả Claude lẫn provider giả: test đổi vai trò `assistant` sang `fake/small` ở Settings › Agent
// (F12 R6) để chat không chọn claude.exe (cần đăng nhập). Ngôn ngữ mặc định theo máy → đổi sang VI ở Settings › Chung.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');

type Hooks = { engineReady(): Promise<unknown>; notices(): unknown[] };

const MESSAGE = 'xin chào M2';

/** Repo git tạm có một commit (đường dẫn có khoảng trắng). */
function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev m2 repo '));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=aidev e2e', '-c', 'user.email=e2e@example.test', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'README.md'), '# m2\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  // Thư mục gốc repo đúng như git báo (tránh lệch 8.3 / hoa thường so với `project.register`).
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim().replaceAll('/', path.sep);
}

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev m2 '));
  const app = await electron.launch({
    executablePath: EXE,
    env: { ...process.env, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.engineReady());
  // Bố cục `wide` (≥ 1 100 px, F16 R4) để sidebar (danh mục Settings, cây session) luôn hiện: cửa sổ mặc định trên
  // runner CI hẹp hơn (~1 008 px) → bố cục `overlay` ẩn sidebar.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));
  await expect(win.locator('.shell')).toHaveAttribute('data-layout', 'wide');
  return { app, win };
}

/**
 * Hộp thoại chọn thư mục của hệ điều hành không điều khiển được bằng Playwright: thay `dialog.showOpenDialog` của main
 * bằng câu trả lời cố định (cùng cách lifecycle.e2e.ts thay `showMessageBox`). Bridge `dialog.pickFolder` vẫn đi qua
 * IPC thật tới main.
 */
async function pickFolderAnswers(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, dir);
}

/** Settings › Chung: tiếng Việt (nhãn theo ngôn ngữ của máy nên tìm theo cả VI / JA); Settings › Agent: assistant → fake/small. */
async function setupViaSettings(win: Page): Promise<void> {
  await win.getByRole('button', { name: /^(Settings|設定)$/ }).click();
  await win.getByRole('button', { name: /^(Chung|一般)$/ }).click();
  await win.getByRole('radio', { name: 'Tiếng Việt' }).check();
  await win.getByRole('button', { name: 'Agent', exact: true }).click();
  const assistant = win.getByRole('group', { name: 'Assistant (chat)' });
  await assistant.getByRole('button', { name: 'Thêm dòng' }).click();
  await assistant.getByRole('combobox', { name: 'Provider dòng 1' }).selectOption('fake');
  await assistant.getByRole('combobox', { name: 'Model dòng 1' }).fill('small');
  await assistant.getByRole('button', { name: 'Lưu' }).click();
  await expect(win.getByText('Đã lưu — áp dụng cho session mới.')).toBeVisible();
  await win.getByRole('button', { name: 'Sessions', exact: true }).click();
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev.
test.describe.configure({ timeout: 180_000 });

test('M2: thêm project (tin cậy) → Ctrl+N chat → câu trả lời của provider giả ở màn Sessions → waiting(input) → mục Chats', async () => {
  const repo = makeRepo();
  const { app, win } = await launch();
  try {
    await setupViaSettings(win);
    // F01 R1 / AC-01-14: "+ Thêm project" cuối cây → nhập đường dẫn → xem cấu hình → tin cậy (F12 R1, R2).
    await win.getByRole('treeitem', { name: '+ Thêm project' }).click();
    const add = win.getByRole('dialog', { name: 'Thêm project' });
    await pickFolderAnswers(app, repo);
    await add.getByRole('button', { name: 'Chọn thư mục…' }).click();
    await add.getByRole('button', { name: 'Tin cậy project này' }).click();
    await expect(add).toBeHidden();
    const name = path.basename(repo);
    await expect(win.getByRole('treeitem', { name: new RegExp(name) })).toBeVisible();

    // F02 R1: Ctrl+N → hộp thoại Session mới, chọn Chat, tin nhắn đầu = yêu cầu; Enter gửi (chat).
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('radio', { name: /Chat/ }).check();
    await expect(dlg.getByRole('combobox', { name: 'Project' })).toHaveValue(/.+/);
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(MESSAGE);
    await dlg.getByRole('button', { name: 'Bắt đầu' }).click();
    await expect(dlg).toBeHidden();

    // F04: khung chat của session mới hiện câu trả lời của provider giả, rồi về "○ rảnh" = waiting(input).
    await expect(win.getByText(`fake: ${MESSAGE}`).first()).toBeVisible({ timeout: 60_000 });
    await expect(win.getByRole('status').filter({ hasText: 'rảnh' })).toBeVisible();
    await expect(win.getByRole('textbox', { name: 'Tin nhắn' })).toBeEnabled();

    // F01 §6 / F04 R8: chat không vào thư mục project của cây, mà nằm ở mục Chats (đếm 1) → danh sách Chats.
    await expect(win.getByRole('treeitem', { name: new RegExp(MESSAGE) })).toHaveCount(0);
    await win.getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
    await expect(win.getByRole('list', { name: 'Chats' }).getByRole('listitem').filter({ hasText: MESSAGE })).toBeVisible();

    // AC-04-06 (một phần, T-16-33): chat chờ lượt sau không tạo thông báo OS — móc E2E ghi lại mọi thông báo main định gửi.
    expect(await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.notices())).toEqual([]);
  } finally {
    await app.close();
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
