/// <reference lib="dom" />
// T-05-57 trên bản đóng gói: nhập kit YAML từ màn Workflows tới lúc chạy được (F05 R14, AC-05-25 đến AC-05-27; INV-21). Engine và git thật, agent giả.
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { call, callError, cleanupTmp, launch, prepare, repoWithRemote, stepStates, tmp } from './packaged.ts';

const workflow = (id: string, title: string, prompt: string) =>
  `schema: aidev/workflow@1\nid: ${id}\ntitle: ${title}\nsteps:\n  - id: xem\n    uses: agent\n    with: { role: assistant, profile: read-only, prompt_file: prompts/${prompt} }\n`;

const KIT = {
  'soat-nhanh.yaml': workflow('soat-nhanh', 'Soát nhanh', 'soat.md'),
  // Đuôi .yml và thư mục con: prompt tính từ thư mục chứa file workflow.
  'them/tom-tat.yml': workflow('tom-tat', 'Tóm tắt repo', 'tom-tat.md'),
  'implement.yaml': workflow('implement', 'Bản của nhóm', 'soat.md'),
  'hong.yaml': `${workflow('hong', 'Hỏng', 'soat.md')}    on_fail: { goto: khong-co, max_attempts: 2, feedback: findings }\n`,
  'prompts/soat.md': 'Soát theo luật của nhóm.\n',
  'them/prompts/tom-tat.md': 'Tóm tắt README.\n',
};

const button = (at: Page | Locator, name: string) => at.getByRole('button', { name, exact: true });
/** Mọi file dưới `dir`, đường dẫn tương đối với `/`; chưa có thư mục → rỗng. */
const filesIn = (dir: string) =>
  !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort();

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-05-25, AC-05-26, AC-05-27: nhập kit → chỉ chép file đã chọn, không đè bản có sẵn; từng workflow phải xem và tin cậy mới chạy được', async () => {
  const kit = tmp('aidev kit của nhóm ');
  for (const [rel, text] of Object.entries(KIT)) {
    fs.mkdirSync(path.dirname(path.join(kit, rel)), { recursive: true });
    fs.writeFileSync(path.join(kit, rel), text);
  }
  const p = repoWithRemote('aidev kit repo ', { 'README.md': '# Repo thử\n' });
  const home = tmp('aidev kit home ');
  const mine = path.join(home, 'workflows');
  const { app, win } = await launch({ AIDEV_HOME: home });
  try {
    const projectId = await prepare(win, p.repo, ['assistant']);
    const state = async (id: string) => (await call<{ state: string }>(win, 'workflow.trustInfo', { source: 'user', id })).state;
    const create = (workflowId: string) => callError(win, 'session.create', { workflowId, projectId, request: 'Nhập kit' });
    // Hộp chọn thư mục của hệ điều hành không điều khiển được: trả thẳng thư mục kit.
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
    }, kit);
    await win.keyboard.press('Control+2');
    await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);
    const dlg = win.getByRole('dialog', { name: 'Nhập kit workflow' });
    const row = (file: string) => dlg.getByRole('row').filter({ has: win.getByRole('checkbox', { name: `Nhập ${file}`, exact: true }) });

    await test.step('bảng kiểm nêu lỗi và chỗ trùng trước khi chép', async () => {
      await button(win, 'Nhập kit').click();
      await expect(dlg.getByText(/^Có 4 file workflow\./)).toBeVisible();
      await expect(row('hong.yaml').getByRole('checkbox')).toBeDisabled();
      await expect(row('hong.yaml')).toContainText('goto phải trỏ tới một bước đứng trước bước này.');
      await expect(row('implement.yaml').getByRole('checkbox')).not.toBeChecked();
      await expect(row('implement.yaml')).toContainText('Trùng workflow có sẵn của app');
      await expect(button(dlg, 'Nhập 2 workflow')).toBeEnabled();
      expect(filesIn(mine)).toEqual([]);
    });

    await test.step('đổi id của bản trùng rồi chép: đúng các file đã chọn và prompt của chúng', async () => {
      await row('implement.yaml').getByRole('checkbox').check();
      await row('implement.yaml').getByRole('textbox').fill('implement-nhom');
      await button(dlg, 'Nhập 3 workflow').click();
      await expect(dlg.getByText(/Đã nhập 3 workflow\./)).toBeVisible();
      expect(filesIn(mine)).toEqual(['implement-nhom.yaml', 'prompts/implement-nhom/soat.md', 'prompts/soat.md', 'prompts/tom-tat.md', 'soat-nhanh.yaml', 'tom-tat.yaml']);
    });

    await test.step('nhập chưa phải là tin cậy: chưa workflow nào tạo được session', async () => {
      for (const id of ['soat-nhanh', 'tom-tat', 'implement-nhom']) {
        expect(await state(id), id).not.toBe('trusted');
        expect(await create(id), id).toMatchObject({ code: 'trust_required' });
      }
    });

    await test.step('xem và tin cậy một workflow: chỉ workflow đó chạy được', async () => {
      await button(dlg, 'Mở soat-nhanh').click();
      await expect(dlg).toHaveCount(0);
      const article = win.getByRole('article', { name: 'Soát nhanh', exact: true });
      await button(article, 'Xem và tin cậy').click();
      await expect(win.getByRole('region', { name: 'File prompt' })).toContainText('Soát theo luật của nhóm.');
      await win.getByRole('checkbox', { name: /Tôi đã đọc hết/ }).check();
      await button(win, 'Tin cậy workflow này').click();
      await expect(article.getByText('Dùng được cho session mới.')).toBeVisible();
      expect(await state('tom-tat')).not.toBe('trusted');
      expect(await create('tom-tat')).toMatchObject({ code: 'trust_required' });
      const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'soat-nhanh', projectId, request: 'Nhập kit' });
      await expect.poll(() => stepStates(win, session.id), { timeout: 60_000 }).toEqual({ xem: 'passed' });
    });

    await test.step('mở bản chưa xác nhận trong ô soạn rồi Lưu: phải đọc toàn văn; chưa lưu thì không ghi gì', async () => {
      const before = fs.readFileSync(path.join(mine, 'tom-tat.yaml'), 'utf8');
      await win.locator('.shell-sidebar').getByRole('button', { name: /^Tóm tắt repo/ }).click();
      await expect(win.getByRole('article', { name: 'Tóm tắt repo', exact: true })).toBeVisible();
      await win.locator('[role=tabpanel]:visible .cm-content').click();
      await win.keyboard.press('Control+End');
      await win.keyboard.insertText('# Ghi chú\n');
      await button(win, 'Lưu').click();
      const ask = win.getByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' });
      await expect(ask).toContainText('Tóm tắt README.');
      await button(ask, 'Chưa lưu').click();
      await expect(ask).toHaveCount(0);
      expect(fs.readFileSync(path.join(mine, 'tom-tat.yaml'), 'utf8')).toBe(before);
      expect(await state('tom-tat')).not.toBe('trusted');
    });
  } finally {
    await app.close();
  }
});
