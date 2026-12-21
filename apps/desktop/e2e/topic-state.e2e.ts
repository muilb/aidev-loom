/// <reference lib="dom" />
// T-16-35 trên bản đóng gói E2E, engine thật: mở app khi đã có việc chờ người → badge "Cần bạn" và mục Slot đúng ngay,
// kể cả sau khi tải lại trang và ở cửa sổ phụ. Engine chỉ đẩy trạng thái đầu một lần cho mỗi kết nối, main nghe trước.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');
/** Workflow chỉ có một bước chờ duyệt: không cần project, git hay agent. Đặt cạnh workflow built-in, xoá khi xong. */
const WORKFLOW_FILE = path.join(path.dirname(EXE), 'resources', 'workflows', 'e2e-wait.yaml');
const WORKFLOW = `schema: aidev/workflow@1
id: e2e-wait
title: E2E chờ duyệt
steps:
  - id: approve
    uses: approval
    with: { title: "Duyệt E2E" }
`;

type Bridge = {
  call(name: string, input: unknown): Promise<unknown>;
  subscribe(topic: string, cb: (events: unknown[]) => void): () => void;
  window: { openSession(id: string): void };
};
type BridgeWindow = { aidev: Bridge };
type G = { __aidevE2E: { engineReady(): Promise<unknown> } };

async function launch(home: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await electron.launch({
    executablePath: EXE,
    env: { ...process.env, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineReady());
  return { app, win };
}

/** Badge trên icon Cần bạn (tên đọc kèm số), mục "Cần bạn" và mục Slot của thanh trạng thái. */
async function expectState(win: Page, pending: number): Promise<void> {
  await expect(win.locator('.shell-iconbar-button[data-screen="needsYou"]')).toHaveAccessibleName(new RegExp(`(^|\\D)${pending}(\\D|$)`));
  await expect(win.locator('.shell-statusbar')).toContainText(new RegExp(`(Cần bạn|要対応)\\D*${pending}(\\D|$)`));
  await expect(win.locator('.shell-statusbar')).toContainText(/▶\s*0\/\d+/);
}

test.describe.configure({ timeout: 180_000 });
test.afterEach(() => fs.rmSync(WORKFLOW_FILE, { force: true }));

test('T-16-35: có việc chờ duyệt, đóng rồi mở lại app → Cần bạn và Slot đúng số ngay; tải lại trang và cửa sổ phụ cũng vậy', async () => {
  fs.writeFileSync(WORKFLOW_FILE, WORKFLOW);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e topic '));
  let { app, win } = await launch(home);
  let sessionId: string;
  try {
    sessionId = await win.evaluate(async () => {
      const out = (await (window as unknown as BridgeWindow).aidev.call('session.create', { workflowId: 'e2e-wait', request: 'chờ duyệt' })) as { session: { id: string } };
      return out.session.id;
    });
    await expectState(win, 1);
  } finally {
    await app.close();
  }

  ({ app, win } = await launch(home));
  try {
    await expectState(win, 1);
    await win.reload();
    await expectState(win, 1);

    const opened = app.waitForEvent('window');
    await win.evaluate((id) => (window as unknown as BridgeWindow).aidev.window.openSession(id), sessionId);
    const second = await opened;
    await second.waitForFunction(() => 'aidev' in window);
    // Hai lượt nghe nối tiếp trong cùng cửa sổ: lượt sau cũng phải nhận trạng thái hiện tại, không phải chờ lần đổi kế.
    for (let i = 0; i < 2; i++) {
      const events = await second.evaluate(() => new Promise<unknown[]>((resolve) => void (window as unknown as BridgeWindow).aidev.subscribe('approvals', resolve)));
      expect(events.at(-1)).toEqual({ type: 'approvals', pending: 1 });
    }
  } finally {
    await app.close();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
