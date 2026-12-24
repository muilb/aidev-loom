/// <reference lib="dom" />
// T-13-19 — màn Audit trên bản đóng gói E2E (AC-13-04 phần E2E; T-13-15, T-13-16, T-13-17), engine thật + provider giả
// (`__AIDEV_E2E__`, kịch bản `echoScript`: một lượt "fake: <tin nhắn>", usage 10 vào / 5 ra) như m2-chat.e2e.ts.
// Dữ liệu audit sinh bằng thao tác thật trong app (Settings, thêm project, một chat), không ghi DB tay. Rồi ở màn Audit:
// lọc theo loại → xác minh chuỗi `ok` → xuất JSONL ra thư mục tạm (hộp chọn thư mục của main được thay bằng câu trả lời cố
// định, bridge `dialog.pickFolder` vẫn qua IPC thật) và đọc lại số dòng → event `audit_exported` → mở báo cáo usage.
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

type Hooks = { engineReady(): Promise<unknown> };

const MESSAGE = 'xin chào Audit';

/** Repo git tạm có một commit (đường dẫn có khoảng trắng). */
function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev audit repo '));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=aidev e2e', '-c', 'user.email=e2e@example.test', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'README.md'), '# audit\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim().replaceAll('/', path.sep);
}

async function launch(home: string): Promise<{ app: ElectronApplication; win: Page }> {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  // Khoá audit cố định cho lần chạy: event được ký (HMAC), xác minh chuỗi kiểm được cả MAC.
  const app = await electron.launch({
    executablePath: EXE,
    env: { ...process.env, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.engineReady());
  // Bố cục `wide` (F16 R4) như m2-chat: cửa sổ mặc định trên runner CI hẹp hơn → sidebar bị ẩn.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));
  await expect(win.locator('.shell')).toHaveAttribute('data-layout', 'wide');
  return { app, win };
}

/** Thay hộp chọn thư mục của hệ điều hành (Playwright không điều khiển được) bằng câu trả lời cố định, như m2-chat.e2e.ts. */
async function pickFolderAnswers(app: ElectronApplication, dir: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, dir);
}

/** Settings › Chung: tiếng Việt; Settings › Agent: assistant → fake/small (không gọi claude.exe). */
async function setupViaSettings(win: Page): Promise<void> {
  await win.keyboard.press('Control+Comma');
  await win.getByRole('button', { name: /^(Chung|一般)$/ }).click();
  await win.getByRole('radio', { name: 'Tiếng Việt' }).check();
  await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
  await win.getByRole('button', { name: 'Agent', exact: true }).click();
  const assistant = win.getByRole('group', { name: 'Assistant (chat)' });
  await assistant.getByRole('button', { name: 'Thêm dòng' }).click();
  await assistant.getByRole('combobox', { name: 'Provider dòng 1' }).selectOption('fake');
  await assistant.getByRole('combobox', { name: 'Model dòng 1' }).fill('small');
  await assistant.getByRole('button', { name: 'Lưu' }).click();
  await expect(win.getByText('Đã lưu — áp dụng cho session mới.')).toBeVisible();
  await win.keyboard.press('Control+1');
}

/** Thêm project (tin cậy) từ cây session, rồi một chat có một lượt trả lời của provider giả. */
async function addProjectAndChat(app: ElectronApplication, win: Page, repo: string): Promise<void> {
  await win.getByRole('treeitem', { name: '+ Thêm project' }).click();
  const add = win.getByRole('dialog', { name: 'Thêm project' });
  await pickFolderAnswers(app, repo);
  await add.getByRole('button', { name: 'Chọn thư mục…' }).click();
  await add.getByRole('button', { name: 'Tin cậy project này' }).click();
  await expect(add).toBeHidden();

  await win.keyboard.press('Control+N');
  const dlg = win.getByRole('dialog', { name: 'Session mới' });
  await dlg.getByRole('radio', { name: /Chat/ }).check();
  await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(MESSAGE);
  await dlg.getByRole('button', { name: 'Bắt đầu' }).click();
  await expect(dlg).toBeHidden();
  await expect(win.getByText(`fake: ${MESSAGE}`).first()).toBeVisible({ timeout: 60_000 });
  // "○ rảnh" = waiting(input): lượt đã ghi xong (`agent_turn`, `agent_turns`).
  await expect(win.getByRole('status').filter({ hasText: 'rảnh' })).toBeVisible();
}

/** Chọn loại event ở thanh lọc; trả về các dòng của bảng event khi đã nạp xong. */
async function filterType(win: Page, type: string) {
  await win.getByRole('group', { name: 'Bộ lọc' }).getByRole('combobox', { name: 'Loại' }).selectOption(type);
  const rows = win.getByRole('table', { name: 'Event audit' }).locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  return rows;
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev.
test.describe.configure({ timeout: 240_000 });

test('AC-13-04 (E2E): màn Audit — lọc theo loại, xác minh chuỗi ok, xuất JSONL đọc lại đúng số dòng, mở báo cáo usage', async () => {
  const repo = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev audit home '));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev audit export '));
  const { app, win } = await launch(home);
  try {
    await setupViaSettings(win);
    await addProjectAndChat(app, win, repo);

    // F16 R13: Ctrl+5 → màn Audit. "Mọi project": `settings_changed` không thuộc project nào.
    await win.keyboard.press('Control+5');
    await expect(win.getByRole('heading', { level: 1, name: 'Audit' })).toBeVisible();
    await win.getByRole('group', { name: 'Bộ lọc' }).getByRole('checkbox', { name: 'Mọi project' }).check();
    const table = win.getByRole('table', { name: 'Event audit' });
    await expect(table.locator('tbody tr').first()).toBeVisible();
    // Thao tác ở trên sinh nhiều loại event (settings_changed, project_registered, session_created, agent_turn…).
    await expect.poll(async () => new Set(await table.locator('tbody tr td:nth-child(3)').allInnerTexts()).size).toBeGreaterThan(2);

    // Lọc theo loại: chỉ còn đúng một `session_created` (chat vừa tạo), kèm session #seq + tiêu đề.
    const created = await filterType(win, 'session_created');
    await expect(created).toHaveCount(1);
    await expect(created.first().locator('td').nth(2)).toHaveText('session_created');
    await expect(created.first().locator('td').nth(3)).toContainText(MESSAGE);
    // `agent_turn`: mọi dòng đúng loại đó; số dòng dùng lại để đối chiếu với báo cáo usage ở cuối.
    const agentTurns = await filterType(win, 'agent_turn');
    await expect.poll(async () => [...new Set(await agentTurns.locator('td:nth-child(3)').allInnerTexts())]).toEqual(['agent_turn']);
    const turns = await agentTurns.count();

    // Xác minh chuỗi (F13 R4): nguyên vẹn, MAC kiểm được hết (khoá của lần chạy này).
    await win.getByRole('button', { name: 'Xác minh chuỗi' }).click();
    const verify = win.getByRole('region', { name: 'Xác minh chuỗi' });
    // Dòng kết quả bắt đầu bằng ký hiệu "✓ " (aria-hidden, vẫn nằm trong textContent); số event định dạng theo ngôn ngữ.
    await expect(verify.getByText(/Chuỗi nguyên vẹn: đã kiểm [\d.,\u00a0\u202f]+ event, tới #\d+\.$/)).toBeVisible({ timeout: 30_000 });
    await expect(verify.getByText(/^Số event chỉ kiểm được hash .*: 0\.$/)).toBeVisible();
    await expect(verify.getByText(/Chuỗi bị (gãy|cắt)/)).toHaveCount(0);

    // Xuất JSONL (F13 R6) theo bộ lọc đang chọn (`session_created`), không kèm transcript → file đúng một dòng event.
    await filterType(win, 'session_created');
    await win.getByRole('button', { name: 'Xuất JSONL', exact: true }).click();
    const panel = win.getByRole('region', { name: 'Xuất JSONL' });
    await pickFolderAnswers(app, out);
    await panel.getByRole('button', { name: 'Chọn thư mục và xuất' }).click();
    await expect(panel.getByText('Đã xuất 1 event ra file:')).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText(/không được ghi vào lịch sử audit/)).toHaveCount(0);
    const files = fs.readdirSync(out);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^aidev-audit-\d{8}-\d{6}\.jsonl$/);
    // Đường dẫn engine trả có thể là dạng tên ngắn 8.3 của thư mục tạm: chỉ so tên file.
    await expect(panel.locator('code.au-path')).toContainText(files[0] ?? '');
    const lines = fs.readFileSync(path.join(out, files[0] ?? ''), 'utf8').split('\n').filter((l) => l !== '');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ kind: 'event', type: 'session_created', actor: 'user' });

    // Lần xuất được ghi vào chuỗi audit (`audit_exported`, actor user).
    const exported = await filterType(win, 'audit_exported');
    await expect(exported).toHaveCount(1);
    await expect(exported.first().locator('td').nth(2)).toHaveText('audit_exported');

    // Báo cáo usage (F13 R7): mặc định nhóm theo project, 7 ngày; dòng Tổng khớp số event `agent_turn` (AC-13-05), mỗi
    // lượt của provider giả 10 token vào / 5 ra.
    await win.getByRole('button', { name: 'Báo cáo usage' }).click();
    await expect(win.getByRole('heading', { level: 2, name: 'Báo cáo usage' })).toBeVisible();
    const tokens = win.getByRole('table', { name: 'Token và chi phí' });
    const total = tokens.getByRole('row').filter({ has: win.getByRole('rowheader', { name: 'Tổng', exact: true }) });
    await expect(total).toHaveCount(1, { timeout: 30_000 });
    const cells = total.getByRole('cell');
    await expect(cells.nth(0)).toHaveText(String(turns));
    await expect(cells.nth(2)).toHaveText(String(10 * turns));
    await expect(cells.nth(3)).toHaveText(String(5 * turns));
    // Quay lại danh sách: bộ lọc event giữ nguyên.
    await win.getByRole('button', { name: 'Quay lại danh sách event' }).click();
    await expect(win.getByRole('group', { name: 'Bộ lọc' }).getByRole('combobox', { name: 'Loại' })).toHaveValue('audit_exported');
  } finally {
    await app.close();
    for (const dir of [repo, home, out]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
