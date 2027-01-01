/// <reference lib="dom" />
// T-05-60 (F05 R12, AC-05-34) trên bản đóng gói: "Nhờ AI sửa" một workflow đã lưu → chat nhận đủ workflow và prompt → so với bản đang lưu →
// nhận → Lưu. Trước lúc Lưu thì file trên đĩa không đổi, kể cả khi đóng màn so sánh hay tắt app. Engine, git, file thật; agent theo kịch bản.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const REQUEST = 'Thêm bước kiểm tra vào workflow này';
// Ngân sách trên trần là của người dùng đặt sẵn: bản AI sửa giữ nguyên thì vẫn nhận được (AC-05-22).
const YAML = ['# Quy trình của nhóm', 'schema: aidev/workflow@1', 'id: sua-loi-nho', 'title: Sửa lỗi nhỏ', 'budget: { turns: 5000 }', 'steps:', '  - id: sua', '    uses: agent', '    with: { role: implementer, profile: workspace-write, prompt_file: prompts/sua-loi-nho/sua.md }', '  - id: luu', '    uses: git.commit', '    with: { message: "fix: {{session.title}}" }', ''].join('\n');
const PROMPT = 'Sửa đúng một lỗi: {{session.request}}\n';
const CHECK = ['  - id: kiem', '    uses: check', '    with: { checks: [unit] }', '    on_fail: { goto: sua, max_attempts: 2, feedback: findings }', ''].join('\n');
const block = JSON.stringify({ yaml: YAML + CHECK, prompts: [{ path: 'prompts/sua-loi-nho/sua.md', text: PROMPT.trimEnd() }], why: [{ step: 'kiem', reason: 'Bạn muốn kiểm tra sau khi sửa.' }], map: [], missing: [] });

const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true });
const compareBox = (win: Page) => win.getByRole('dialog', { name: 'So bản AI sửa với bản đang lưu: Sửa lỗi nhỏ' });

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

async function openChat(win: Page): Promise<void> {
  await win.keyboard.press('Control+1');
  await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
  await win.getByRole('list', { name: 'Chats' }).getByRole('button', { name: new RegExp(REQUEST) }).click();
}

test('AC-05-34: sửa workflow đã lưu bằng lời; đóng màn so sánh hay tắt app thì file không đổi, nhận rồi Lưu mới ghi', async () => {
  const p = repoWithRemote('aidev sua wf ', { '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n', 'a.ts': 'export const a = 1;\n' });
  const dir = tmp('aidev sua wf script ');
  const [script, record, home] = [path.join(dir, 'kịch bản.yaml'), path.join(dir, 'luot.jsonl'), tmp('aidev sua wf home ')];
  fs.writeFileSync(script, JSON.stringify({ schema: 'aidev/fake-script@1', steps: { chat: { text: `Đây là bản sửa.\n\n\`\`\`aidev-workflow\n${block}\n\`\`\`\n`, record } } }));
  const file = path.join(home, 'workflows', 'sua-loi-nho.yaml');
  const prompt = path.join(home, 'workflows', 'prompts', 'sua-loi-nho', 'sua.md');
  fs.mkdirSync(path.dirname(prompt), { recursive: true });
  fs.writeFileSync(file, YAML);
  fs.writeFileSync(prompt, PROMPT);
  const untouched = () => expect([fs.readFileSync(file, 'utf8'), fs.readFileSync(prompt, 'utf8')]).toEqual([YAML, PROMPT]);
  const env = { AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: script };

  const first = await launch(env);
  try {
    const { win } = first;
    const projectId = await prepare(win, p.repo, ['assistant', 'implementer']);
    await test.step('"Nhờ AI sửa" mở chat mới, đính kèm sẵn workflow', async () => {
      await win.keyboard.press('Control+2');
      await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);
      await win.getByRole('button', { name: /^Sửa lỗi nhỏ/ }).click();
      await button(win, 'Nhờ AI sửa').click();
      const dialog = win.getByRole('dialog', { name: 'Session mới' });
      await expect(dialog.getByRole('list', { name: 'File đính kèm' }).getByRole('listitem')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
      await dialog.getByRole('textbox', { name: 'Yêu cầu' }).fill(REQUEST);
      await dialog.getByRole('button', { name: /^Bắt đầu/ }).click();
      await expect(win.getByRole('status').filter({ hasText: 'rảnh' })).toBeVisible({ timeout: 60_000 });
      const { prompt: sent } = JSON.parse(fs.readFileSync(record, 'utf8').split('\n')[0] ?? '{}') as { prompt: string };
      expect(sent).toContain(`===== sua-loi-nho.yaml =====\n${YAML}\n===== prompts/sua-loi-nho/sua.md =====\n${PROMPT}`);
    });
    await test.step('màn so sánh hiện đúng phần thêm; đóng thì không có gì đổi', async () => {
      await button(win, 'Soạn workflow').click();
      await button(win, 'Xem bản nháp').click({ timeout: 60_000 });
      await button(win, 'So với bản đang lưu').click();
      await expect(compareBox(win).locator('.cg-add')).toHaveText(CHECK.trimEnd().split('\n').map((l) => `+${l}`));
      await expect(compareBox(win).locator('.cg-del')).toHaveCount(0);
      await compareBox(win).getByRole('button', { name: 'Đóng' }).click();
      await expect(compareBox(win)).toHaveCount(0);
      await expect(win.getByRole('list', { name: 'Lưu ý' })).toContainText('Ngân sách lớn hơn trần trong Cài đặt. Bản đang lưu cũng vậy.');
      untouched();
    });
    await test.step('file đổi từ lúc nhờ AI → màn so sánh nói rõ; trả lại như cũ thì thôi', async () => {
      const note = compareBox(win).getByText(/File workflow đã đổi từ lúc bạn nhờ AI/);
      for (const [yaml, count] of [[`${YAML}# thêm tay\n`, 1], [YAML, 0]] as const) {
        fs.writeFileSync(file, yaml);
        await expect(async () => {
          await button(win, 'So với bản đang lưu').click();
          await expect(compareBox(win).locator('.cg-del')).toHaveCount(count, { timeout: 2000 });
          await expect(note).toHaveCount(count);
          await expect(compareBox(win).getByRole('alert')).toHaveCount(0);
          await compareBox(win).getByRole('button', { name: 'Đóng' }).click();
        }).toPass({ timeout: 20_000 });
      }
      untouched();
    });
    await test.step('bản đang lưu có bước duyệt mà bản AI sửa không có → màn so sánh nêu tên bước', async () => {
      const lost = compareBox(win).getByText('Bản sửa bỏ bước “duyet”, bước này trước đây luôn chạy.');
      for (const [yaml, count] of [[`${YAML}  - id: duyet\n    uses: approval\n    with: { title: Duyệt }\n`, 1], [YAML, 0]] as const) {
        fs.writeFileSync(file, yaml);
        await expect(async () => {
          await button(win, 'So với bản đang lưu').click();
          await expect(compareBox(win).locator('.cg-del')).toHaveCount(count * 3, { timeout: 2000 });
          await expect(lost).toHaveCount(count);
          await compareBox(win).getByRole('button', { name: 'Đóng' }).click();
        }).toPass({ timeout: 20_000 });
      }
      untouched();
    });
  } finally {
    await first.app.close();
  }
  untouched();

  const second = await launch(env);
  try {
    const { win } = second;
    await test.step('mở lại app: vẫn nhận được, vào ô soạn mà chưa ghi gì', async () => {
      await openChat(win);
      await button(win, 'Xem bản nháp').click();
      await button(win, 'So với bản đang lưu').click();
      await compareBox(win).getByRole('button', { name: 'Nhận và mở trong ô soạn' }).click();
      await expect(win.getByRole('article', { name: 'Sửa lỗi nhỏ', exact: true })).toBeVisible();
      await expect(button(win, 'Lưu')).toBeEnabled();
      untouched();
    });
    await test.step('Lưu, xác nhận → ghi đúng file đó, không thêm workflow nào', async () => {
      await button(win, 'Lưu').click();
      await win.getByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' }).getByRole('button', { name: 'Đã đọc, lưu' }).click();
      await expect(win.getByText('Đã lưu.', { exact: true })).toBeVisible();
      expect([fs.readFileSync(file, 'utf8'), fs.readFileSync(prompt, 'utf8')]).toEqual([YAML + CHECK, PROMPT]);
      expect(fs.readdirSync(path.dirname(file)).sort()).toEqual(['prompts', 'sua-loi-nho.yaml']);
      expect((await call<{ state: string }>(win, 'workflow.trustInfo', { source: 'user', id: 'sua-loi-nho' })).state).toBe('trusted');
    });
  } finally {
    await second.app.close();
  }
});
