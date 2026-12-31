/// <reference lib="dom" />
// T-04-34 (F03 R4c, R4d) trên bản đóng gói E2E: câu trả lời hiện dần trong chat, engine thật + provider giả. Kịch bản
// `partial` (`aidev/fake-script@1`) gửi từng mẩu chữ dở và dừng ở file "cổng" tới khi test mở, nên "đang viết dở" do test điều
// khiển, không đoán bằng thời gian. Nhịp gom, đợt vẽ và a11y đã có test đơn vị (kernel `runner-partial`,
// apps/ui `transcript/`); ở đây kiểm cả đường provider → engine → main → trang.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const QUESTION = 'Hỏi về chữ hiện dần';
const PARTS = ['Phần đầu, ', 'phần giữa, ', 'phần cuối.'] as const;
const ANSWER = PARTS.join('');
const CUT_NOTE = 'Bị ngắt — phần này không được lưu';

const partial = (win: Page) => win.locator('.tr-partial-open');
const interrupted = (win: Page) => win.locator('.tr-partial-cut');
const log = (win: Page) => win.getByRole('log', { name: 'Hội thoại' });
const status = (win: Page, text: string) => win.getByRole('status').filter({ hasText: text });

/** App có một chat đang viết: mẩu đầu đã hiện, model dừng trước cổng 1; mở cổng 1 → mẩu giữa, cổng 2 → mẩu cuối và xong. */
async function writingChat(prefix: string) {
  const gates = tmp(`${prefix} cổng `);
  const gate = (n: 1 | 2): string => path.join(gates, `cổng ${n}`);
  const script = path.join(gates, 'kịch bản.yaml');
  // JSON là YAML hợp lệ: đường dẫn Windows giữ nguyên `\`.
  const turn = { partial: [PARTS[0], { wait: gate(1) }, PARTS[1], { wait: gate(2) }, PARTS[2]] };
  fs.writeFileSync(script, JSON.stringify({ schema: 'aidev/fake-script@1', steps: { chat: turn } }));
  const { repo } = repoWithRemote(`${prefix} `, { 'README.md': '# chữ hiện dần\n' });
  const { app, win } = await launch({ AIDEV_HOME: tmp(`${prefix} home `), AIDEV_E2E_FAKE_SCRIPT: script });
  const projectId = await prepare(win, repo, ['assistant']);
  await call(win, 'session.create', { workflowId: 'chat', projectId, request: QUESTION });
  await openChat(win);
  await expect(partial(win)).toHaveText(PARTS[0].trim(), { timeout: 60_000 });
  return { app, win, openGate: (n: 1 | 2) => fs.writeFileSync(gate(n), '') };
}

const showChats = (win: Page) => win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
async function openChat(win: Page): Promise<void> {
  await showChats(win);
  await win.getByRole('list', { name: 'Chats' }).getByRole('button', { name: new RegExp(QUESTION) }).first().click();
}

/** Lượt đã xong: câu trả lời đầy đủ có đúng một lần trong hội thoại, không còn chữ dở nào cạnh nó. */
async function expectOnlyFullAnswer(win: Page): Promise<void> {
  await expect(log(win).getByText(ANSWER)).toHaveCount(1);
  await expect(win.locator('.tr-partial')).toHaveCount(0);
  await expect(win.getByText(PARTS[0].trim())).toHaveCount(1);
}

type Invoke = (e: unknown, name: unknown, ...rest: unknown[]) => Promise<unknown>;
type Held = { __held?: { count: number; release(): void } };

/**
 * Giữ ở main câu trả lời của mọi lời gọi `name` từ lúc này: engine đã trả lời, trang thì chưa nhận, tới khi `release()`.
 * Playwright không chen được vào IPC nên bọc hàm xử lý mà `ipcMain` đang giữ (`_invokeHandlers`, nội bộ của Electron).
 */
async function holdReplies(app: ElectronApplication, name: string) {
  await app.evaluate(({ ipcMain }, held) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Invoke> })._invokeHandlers;
    const real = handlers.get('aidev:call');
    if (!real) throw new Error('không thấy hàm xử lý aidev:call');
    let release = (): void => undefined;
    const opened = new Promise<void>((r) => (release = r));
    const state = { count: 0, release };
    (globalThis as Held).__held = state;
    handlers.set('aidev:call', async (e, called, ...rest) => {
      const reply = await real(e, called, ...rest);
      if (called === held) {
        state.count += 1;
        await opened;
      }
      return reply;
    });
  }, name);
  return {
    count: () => app.evaluate(() => (globalThis as Held).__held?.count ?? 0),
    release: () => app.evaluate(() => (globalThis as Held).__held?.release()),
  };
}

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

test('AC-03-18, AC-03-22: chữ hiện dần; tải lại màn giữa chừng vẫn thấy phần đã hiện rồi nối tiếp; xong thì chỉ còn bản đầy đủ', async () => {
  const { app, win, openGate } = await writingChat('aidev chu dan');
  try {
    // Khối đang viết nằm ngoài vùng `log`: trình đọc màn hình không đọc từng mẩu (AC-03-21).
    await expect(partial(win)).toHaveAttribute('aria-busy', 'true');
    await expect(log(win)).not.toContainText(PARTS[0].trim());

    await win.reload();
    await openChat(win);
    await expect(partial(win)).toHaveText(PARTS[0].trim());
    openGate(1);
    await expect(partial(win)).toHaveText(`${PARTS[0]}${PARTS[1]}`.trim());
    openGate(2);
    await expectOnlyFullAnswer(win);
    await expect(status(win, 'rảnh')).toBeVisible();

    await win.reload();
    await openChat(win);
    await expectOnlyFullAnswer(win);
  } finally {
    await app.close();
  }
});

test('AC-03-22 (T-04-37): mở lại chat đúng lúc khối vừa xong, trang đầu mang bản cũ của khối tới sau → khối cũ không hiện lại cạnh câu trả lời đầy đủ', async () => {
  const { app, win, openGate } = await writingChat('aidev chu dan muon');
  try {
    await showChats(win);
    await expect(partial(win)).toHaveCount(0);
    const replies = await holdReplies(app, 'session.transcript');
    await openChat(win);
    // Engine đã trả trang đầu lúc khối còn đang viết; trang chưa nhận được.
    await expect.poll(() => replies.count()).toBe(1);
    openGate(1);
    openGate(2);
    // Trạng thái đẩy sau mục transcript trên cùng một đường: thấy "rảnh" là trang đã nhận câu trả lời và event đóng khối.
    await expect(status(win, 'rảnh')).toBeVisible();
    await replies.release();
    await expectOnlyFullAnswer(win);
  } finally {
    await app.close();
  }
});

test('AC-03-19: Dừng lượt khi khối đang viết → giữ phần đã hiện, có nhãn bị ngắt; tải lại màn thì mất', async () => {
  const { app, win } = await writingChat('aidev chu dan dung');
  try {
    await win.getByRole('button', { name: 'Dừng lượt' }).click();
    // Provider báo `usage` ngay trước mục dừng: khối vẫn phải đóng là "bị ngắt" chứ không phải "xong" (T-04-37).
    await expect(interrupted(win)).toHaveText(`${PARTS[0].trim()}${CUT_NOTE}`);
    await expect(partial(win)).toHaveCount(0);
    await expect(status(win, 'rảnh')).toBeVisible();

    await win.reload();
    await openChat(win);
    // Tự bấm dừng thì không phải lỗi (T-04-38).
    await expect(log(win).getByText('Đã dừng lượt.')).toHaveCount(1);
    await expect(log(win).locator('.tr-error')).toHaveCount(0);
    await expect(win.locator('.tr-partial')).toHaveCount(0);
    await expect(win.getByText(PARTS[0].trim())).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('AC-16-26: engine chết lúc chat đang viết → khối đang viết thành bị ngắt; engine chạy lại, chat tiếp tục và gửi tin mới được mà không mở lại cửa sổ', async () => {
  const { app, win, openGate } = await writingChat('aidev chu dan engine chet');
  try {
    const ready = () => app.evaluate(() => (globalThis as unknown as { __aidevE2E: { engineReady(): Promise<{ pid: number }> } }).__aidevE2E.engineReady());
    const { pid } = await ready();
    const banner = win.getByRole('region', { name: 'Kết nối engine' });
    process.kill(pid);
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(partial(win)).toHaveCount(0);
    await expect(interrupted(win)).toHaveText(`${PARTS[0].trim()}${CUT_NOTE}`);

    await expect(banner).toHaveCount(0, { timeout: 60_000 });
    expect((await ready()).pid).not.toBe(pid);
    const { items } = await call<{ items: { id: string }[] }>(win, 'chat.list', {});
    expect(await call(win, 'session.get', { sessionId: items[0]?.id })).toMatchObject({ state: 'failed', stateReason: 'interrupted' });

    openGate(1);
    openGate(2);
    // Tin dở chạy lại bằng nút của chat, rồi gửi tin mới như thường.
    await win.getByRole('button', { name: 'Tiếp tục chat' }).click();
    await expect(log(win).getByText(ANSWER)).toHaveCount(1, { timeout: 60_000 });
    await expect(status(win, 'rảnh')).toBeVisible();
    const box = win.locator('form.ch-composer').getByRole('textbox', { name: 'Tin nhắn' });
    await box.fill('Viết tiếp đi');
    await box.press('Enter');
    await expect(log(win).getByText(ANSWER)).toHaveCount(2, { timeout: 60_000 });
    await expect(status(win, 'rảnh')).toBeVisible();
  } finally {
    await app.close();
  }
});
