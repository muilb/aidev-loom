/// <reference lib="dom" />
// Soạn workflow trong chat tới lúc lưu và chạy được, trên bản đóng gói (F04 R12, F05 R12; T-05-45 tới T-05-48): engine và git thật, agent theo kịch bản.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const REQUEST = 'Tôi hay phải sửa lỗi nhỏ';
const YAML = ['schema: aidev/workflow@1', 'id: sua-loi-nho', 'title: Sửa lỗi nhỏ', 'steps:', '  - id: sua', '    uses: agent', '    with: { role: implementer, profile: workspace-write, prompt_file: prompts/sua-loi-nho/sua.md }', '  - id: luu', '    uses: git.commit', '    with: { message: "fix: {{session.title}}" }', '  - id: kiem', '    uses: check', '    with: { checks: [unit] }', '    on_fail: { goto: sua, max_attempts: 2, feedback: findings }', ''].join('\n');
const block = JSON.stringify({ yaml: YAML, prompts: [{ path: 'prompts/sua-loi-nho/sua.md', text: 'Sửa đúng một lỗi: {{session.request}}' }], why: [{ step: 'sua', reason: 'Sửa trước rồi mới kiểm.' }, { step: 'luu', reason: 'Giữ lại phần đã sửa.' }, { step: 'kiem', reason: 'Chắc không làm hỏng gì.' }], map: [], missing: [] });
const SCRIPT = ['schema: aidev/fake-script@1', 'steps:', '  chat:', '    text: |', '      Đây là bản nháp.', '', '      ```aidev-workflow', `      ${block}`, '      ```', ''].join('\n');

const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true });

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-04-18, AC-05-23: "Soạn workflow" → xem bản nháp → mở trong ô soạn → xác nhận, lưu; trước đó chưa có file nào', async () => {
  const p = repoWithRemote('aidev soan wf ', { '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n', 'a.ts': 'export const a = 1;\n' });
  const script = path.join(tmp('aidev soan wf script '), 'kịch bản.yaml');
  fs.writeFileSync(script, SCRIPT);
  const home = tmp('aidev soan wf home ');
  const file = path.join(home, 'workflows', 'sua-loi-nho.yaml');
  const { app, win } = await launch({ AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: script });
  try {
    const projectId = await prepare(win, p.repo, ['assistant', 'implementer']);
    const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'chat', projectId, request: REQUEST });
    await expect.poll(async () => (await call<{ waitingFor: string | null }>(win, 'session.get', { sessionId: session.id })).waitingFor, { timeout: 60_000 }).toBe('input');
    await win.keyboard.press('Control+1');
    await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
    await win.getByRole('list', { name: 'Chats' }).getByRole('button', { name: new RegExp(REQUEST) }).click();

    await test.step('khối ở lượt thường chỉ là chữ; sau "Soạn workflow" thì thành bản nháp', async () => {
      await expect(button(win, 'Soạn workflow')).toBeEnabled();
      await expect(button(win, 'Xem bản nháp')).toHaveCount(0);
      await win.getByRole('textbox', { name: 'Tin nhắn' }).fill('Soạn workflow cho việc đó');
      await button(win, 'Soạn workflow').click();
      await button(win, 'Xem bản nháp').click({ timeout: 60_000 });
    });

    await test.step('engine kiểm và chạy thử: không lỗi, có lý do, nói rõ được phép làm gì', async () => {
      await expect(win.getByText(/^Chạy tới hết workflow/)).toBeVisible();
      await expect(win.getByRole('region', { name: /^Bản nháp có/ })).toHaveCount(0);
      await expect(win.getByText('Chắc không làm hỏng gì.')).toBeVisible();
      await expect(win.getByRole('region', { name: 'Workflow này được phép' })).toContainText('Sửa file trong worktree, ở bước: sua');
      expect(fs.existsSync(file)).toBe(false);
    });

    await test.step('mở trong ô soạn, huỷ xác nhận thì chưa ghi gì; đồng ý thì lưu và được tin cậy', async () => {
      await button(win, 'Mở trong ô soạn').click();
      await expect(win.getByRole('article', { name: 'Sửa lỗi nhỏ', exact: true })).toBeVisible();
      const ask = win.getByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' });
      await button(win, 'Lưu').click();
      await expect(ask).toContainText('Sửa đúng một lỗi');
      await expect(ask).toContainText('Không tạo PR');
      await ask.getByRole('button', { name: 'Chưa lưu' }).click();
      await expect(ask).toHaveCount(0);
      expect(fs.existsSync(file)).toBe(false);
      await button(win, 'Lưu').click();
      await ask.getByRole('button', { name: 'Đã đọc, lưu' }).click();
      await expect(win.getByText('Đã lưu.', { exact: true })).toBeVisible();
      expect(fs.readFileSync(file, 'utf8')).toBe(YAML);
      const info = await call<{ state: string }>(win, 'workflow.trustInfo', { source: 'user', id: 'sua-loi-nho' });
      expect(info.state).toBe('trusted');
    });
  } finally {
    await app.close();
  }
});
