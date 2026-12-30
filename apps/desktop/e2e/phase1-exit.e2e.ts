/// <reference lib="dom" />
// T-16-14 — E2E tiêu chí thoát Phase 1 (README §5 Phase 1) + ảnh chụp 6 màn VI/JA (AC-16-10), bản đóng gói E2E,
// engine thật + provider giả (`__AIDEV_E2E__`, kịch bản `echoScript` → "fake: <tin nhắn>"), như m2-chat.e2e.ts.
// Luồng: thêm project (tin cậy) → chat → provider trả lời → khởi động lại app (cùng AIDEV_HOME) → thấy lịch sử →
// đổi VI ↔ JA → chụp 6 màn (F16 §3 / R2: Sessions · Workflows · Projects · Memory · Audit · Settings).
//
// Ảnh chụp:
// - Luôn ghi PNG vào `test-results/screens/<vi|ja>/` (CI upload làm artifact `e2e-screens`, kể cả khi xanh) và kiểm
//   bằng DOM: không có phần tử chữ nào bị cắt (`overflow` ẩn mà nội dung rộng / cao hơn khung) hay tràn khỏi cửa sổ.
// - So với ảnh chuẩn `e2e/__screenshots__/phase1-exit.e2e.ts/<vi|ja>-<màn>.png` bằng `toHaveScreenshot` khi chạy trên
//   CI (`CI=true`) hoặc `AIDEV_E2E_SHOTS=compare`. Ảnh chuẩn chỉ sinh trên runner windows-latest (font, ClearType):
//   workflow `e2e` › Run workflow › `update_screenshots` → tải artifact `e2e-screenshot-baselines` → chép vào
//   `apps/desktop/e2e/__screenshots__/` → commit (xem e2e/README.md).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { useWideLayout } from './packaged.ts';
import { withBanner } from './shots.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');
const SHOTS_DIR = path.join(ROOT, 'test-results', 'screens');
const COMPARE = process.env['AIDEV_E2E_SHOTS'] === 'compare' || (process.env['CI'] === 'true' && process.env['AIDEV_E2E_SHOTS'] !== 'off');

type Hooks = { engineReady(): Promise<unknown> };

const PROJECT = 'web-shop';
const MESSAGE = 'Xin chào, repo này có gì?';

/** 6 màn Phase 1 (F16 §3, R2) và phím tắt mở màn (R13) — Cần bạn là hàng việc chờ, không thuộc 6 màn. */
const SCREENS = [
  { id: 'sessions', key: 'Control+1' },
  { id: 'workflows', key: 'Control+2' },
  { id: 'projects', key: 'Control+3' },
  { id: 'memory', key: 'Control+4' },
  { id: 'audit', key: 'Control+5' },
  { id: 'settings', key: 'Control+Comma' },
] as const;

const LANGS = [
  { id: 'vi', radio: 'Tiếng Việt' },
  { id: 'ja', radio: '日本語' },
] as const;

/**
 * Repo git tạm, một commit, đường dẫn CỐ ĐỊNH `<tmp>/aidev p1 e2e/web-shop` (có khoảng trắng): tên và đường dẫn
 * project hiện trên ảnh màn Projects, nên trên runner CI ảnh không đổi giữa các lần chạy (không cần che).
 */
function makeRepo(): string {
  const parent = path.join(os.tmpdir(), 'aidev p1 e2e');
  fs.rmSync(parent, { recursive: true, force: true });
  const dir = path.join(parent, PROJECT);
  fs.mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=aidev e2e', '-c', 'user.email=e2e@example.test', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  // Danh tính git hiện trên màn Projects: cố định trong repo, không lấy danh tính của máy.
  git('config', 'user.name', 'aidev e2e');
  git('config', 'user.email', 'e2e@example.test');
  fs.writeFileSync(path.join(dir, 'README.md'), '# web-shop\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim().replaceAll('/', path.sep);
}

async function launch(home: string): Promise<{ app: ElectronApplication; win: Page }> {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  const app = await electron.launch({
    executablePath: EXE,
    // Ảnh cùng kích thước điểm ảnh trên mọi máy (máy dev hay để 125 %).
    args: ['--force-device-scale-factor=1'],
    env: { ...process.env, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.engineReady());
  await useWideLayout(app, win);
  return { app, win };
}

async function pickFolderAnswers(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, dir);
}

/** Settings › Chung: chọn ngôn ngữ (nhãn radio giữ tên gốc ở mọi ngôn ngữ). */
async function setLanguage(win: Page, radio: string): Promise<void> {
  await win.keyboard.press('Control+Comma');
  await win.getByRole('button', { name: /^(Chung|一般)$/ }).click();
  // Ô chọn chỉ đổi khi engine đã lưu xong, nên không dùng `check()` (nó đòi trạng thái đổi ngay sau khi bấm).
  const choice = win.getByRole('radio', { name: radio });
  await choice.click();
  await expect(choice).toBeChecked();
  await expect(win.locator('html')).toHaveAttribute('lang', radio === '日本語' ? 'ja' : 'vi');
}

/** Lần chạy đầu: VI + assistant → fake/small (Settings › Agent, F12 R6) để chat không gọi claude.exe. */
async function setupViaSettings(win: Page): Promise<void> {
  await setLanguage(win, 'Tiếng Việt');
  await win.getByRole('button', { name: 'Agent', exact: true }).click();
  await win.getByRole('button', { name: 'Sửa Assistant (chat)' }).click();
  const assistant = win.getByRole('group', { name: 'Assistant (chat)' });
  await assistant.getByRole('button', { name: 'Thêm dòng' }).click();
  await assistant.getByRole('combobox', { name: 'Provider dòng 1' }).selectOption('fake');
  await assistant.getByRole('combobox', { name: 'Model dòng 1' }).fill('small');
  await assistant.getByRole('button', { name: 'Lưu' }).click();
  await expect(win.getByText('Đã lưu — áp dụng cho session mới.')).toBeVisible();
  await win.keyboard.press('Control+1');
}

/**
 * Chữ bị cắt / tràn (AC-16-10) đo bằng DOM, không phụ thuộc font của máy: phần tử có chữ mà nội dung rộng / cao hơn
 * khung khi `overflow` không cho cuộn (hidden / clip, kể cả `text-overflow: ellipsis`), hoặc nằm lấn ra ngoài cửa sổ.
 * Bỏ qua ô nhập (giá trị người dùng gõ), phần tử không hiện và chữ chỉ dành cho trình đọc màn hình.
 */
async function clippedText(win: Page): Promise<string[]> {
  return win.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      if (el.closest('input, textarea, select, [contenteditable="true"], [aria-hidden="true"]')) continue;
      const text = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (!text) continue;
      const r = el.getBoundingClientRect();
      // ≤ 1 px: chữ chỉ cho trình đọc màn hình (`.visually-hidden`, NFR-09), cố ý không hiện.
      if (r.width <= 1 || r.height <= 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden') continue;
      const label = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : ''} "${text.slice(0, 60)}"`;
      const hidesX = ['hidden', 'clip'].includes(cs.overflowX);
      const hidesY = ['hidden', 'clip'].includes(cs.overflowY);
      if (hidesX && el.scrollWidth > el.clientWidth + 1) out.push(`cắt ngang: ${label}`);
      else if (hidesY && el.scrollHeight > el.clientHeight + 1) out.push(`cắt dọc: ${label}`);
      else if (r.right > vw + 1 || r.bottom > vh + 1) out.push(`tràn cửa sổ: ${label}`);
    }
    return out;
  });
}

/** Vùng đổi theo lần chạy (thời gian, đường dẫn tạm, id) — che khi so ảnh. */
function volatile(win: Page): Locator[] {
  return [win.locator('time'), win.locator('[data-volatile]')];
}

/**
 * Về trạng thái chụp ổn định: không hover / tooltip, không focus ring, không caret. Chuột để ở mép phải thanh trạng
 * thái: các mục xếp từ trái nên chỗ này luôn trống (giữa thanh thì mục cuối dài ra là bị trỏ vào).
 */
async function settle(win: Page): Promise<void> {
  await win.mouse.move(1270, 790);
  await expect(win.locator(':is(a, button, input, select, textarea, [role="treeitem"], [role="listitem"]):hover')).toHaveCount(0);
  await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(win.locator('.shell-tooltip')).toHaveCount(0);
  await win.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** `common:status.loading` ở VI / JA: mọi màn và khung (`Suspense` của màn nạp trễ) dùng chung câu này. */
const LOADING_TEXT = /^(Đang tải…|読み込み中…)$/;

/**
 * Chờ màn đang mở nạp xong: khung chính của nó có nội dung và không chỗ nào còn "Đang tải…". Màn nạp trễ (`lazy`)
 * ở lần mở đầu tiên hiện câu này, nên không chờ thì ảnh phụ thuộc tốc độ máy. Chưa xong sau 15 s → test đỏ.
 */
async function waitLoaded(win: Page, screen: (typeof SCREENS)[number]): Promise<void> {
  const host = win.locator(`.shell-screen[data-screen="${screen.id}"]`);
  await expect(host).toBeVisible();
  await expect(win.locator('.shell').getByText(LOADING_TEXT).filter({ visible: true }), `màn ${screen.id} chưa nạp xong`).toHaveCount(0);
  await expect(host).toHaveText(/\S/);
}

async function openScreen(win: Page, screen: (typeof SCREENS)[number]): Promise<void> {
  await win.keyboard.press(screen.key);
  await expect(win.locator(`.shell-iconbar-button[data-screen="${screen.id}"]`)).toHaveAttribute('aria-current', 'page');
  if (screen.id === 'sessions') {
    // Mở lại chat đã có (lịch sử sau khởi động lại) để khung chính là F04, không phải trang trống.
    await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^(Chats|チャット)\s*1$/ }).click();
    await win.getByRole('list', { name: /^(Chats|チャット)$/ }).getByRole('listitem').filter({ hasText: MESSAGE }).first().click();
    await expect(win.getByText(`fake: ${MESSAGE}`).first()).toBeVisible();
  } else if (screen.id === 'projects') {
    // Chỉ phần tử đang hiện: sidebar của màn ẩn (Workflows có ô đổi project, F16 R5) cũng nằm trong `.shell-sidebar`.
    await win.locator('.shell-sidebar').getByText(PROJECT, { exact: true }).filter({ visible: true }).first().click();
  } else if (screen.id === 'settings') {
    await win.getByRole('button', { name: /^(Chung|一般)$/ }).click();
  }
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; luồng gồm hai lần khởi động + 12 ảnh.
test.describe.configure({ timeout: 300_000 });

test('AC-16-10: tiêu chí thoát Phase 1 (project → chat → khởi động lại thấy lịch sử → VI ↔ JA) + ảnh chụp 6 màn VI/JA không chữ tràn / bị cắt', async () => {
  const repo = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev p1 home '));
  fs.rmSync(SHOTS_DIR, { recursive: true, force: true });

  // Lần chạy 1: thêm project + chat, provider giả trả lời.
  let { app, win } = await launch(home);
  try {
    await setupViaSettings(win);
    await win.getByRole('treeitem', { name: '+ Thêm project' }).click();
    const add = win.getByRole('dialog', { name: 'Thêm project' });
    await pickFolderAnswers(app, repo);
    await add.getByRole('button', { name: 'Chọn thư mục…' }).click();
    await add.getByRole('button', { name: 'Tin cậy project này' }).click();
    await expect(add).toBeHidden();
    await expect(win.getByRole('treeitem', { name: new RegExp(PROJECT) })).toBeVisible();

    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('radio', { name: /Chat/ }).check();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(MESSAGE);
    await dlg.getByRole('button', { name: 'Bắt đầu' }).click();
    await expect(dlg).toBeHidden();
    await expect(win.getByText(`fake: ${MESSAGE}`).first()).toBeVisible({ timeout: 60_000 });
    await expect(win.getByRole('status').filter({ hasText: 'rảnh' })).toBeVisible();
    // Project đang chọn (F16 R5) được khung lưu trễ qua `settings.update`: chờ lưu xong rồi mới đóng, để lần mở sau
    // (R10) và thanh trạng thái trên ảnh luôn là `web-shop`.
    await expect
      .poll(() =>
        win.evaluate(async () => {
          const aidev = (window as unknown as { aidev: { call(m: string, p: unknown): Promise<{ ui: { selectedProjectId: string | null } }> } }).aidev;
          return (await aidev.call('settings.get', {})).ui.selectedProjectId;
        }),
      )
      .not.toBeNull();
  } finally {
    await app.close();
  }

  // Lần chạy 2 (cùng AIDEV_HOME): lịch sử chat còn, rồi chụp 6 màn ở VI và JA.
  ({ app, win } = await launch(home));
  try {
    await win.keyboard.press('Control+1');
    await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
    await expect(win.getByRole('list', { name: 'Chats' }).getByRole('listitem').filter({ hasText: MESSAGE })).toBeVisible();
    await expect(win.locator('.shell-statusbar')).toContainText(PROJECT);

    const problems: string[] = [];
    for (const lang of LANGS) {
      await setLanguage(win, lang.radio);
      for (const screen of SCREENS) {
        await openScreen(win, screen);
        await waitLoaded(win, screen);
        await settle(win);
        const name = `${lang.id}-${screen.id}.png`;
        const file = path.join(SHOTS_DIR, lang.id, `${SCREENS.indexOf(screen) + 1}-${screen.id}.png`);
        await win.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
        test.info().attachments.push({ name, contentType: 'image/png', path: file });
        // Projects và Settings › Chung (bản JA, lúc còn dòng "保存しました") dài hơn cửa sổ 800 px nên trang vẫn cuộn; các màn khác thì không.
        await withBanner(win, screen.id, { fits: screen.id !== 'projects' && screen.id !== 'settings' });
        for (const p of await clippedText(win)) problems.push(`${lang.id}/${screen.id}: ${p}`);
        if (COMPARE) {
          await expect.soft(win, `ảnh ${name} khác ảnh chuẩn`).toHaveScreenshot(name, {
            animations: 'disabled',
            caret: 'hide',
            mask: volatile(win),
          });
        }
      }
    }
    expect(problems, 'chữ bị cắt / tràn (AC-16-10)').toEqual([]);
  } finally {
    await app.close();
    fs.rmSync(path.dirname(repo), { recursive: true, force: true });
  }
});
