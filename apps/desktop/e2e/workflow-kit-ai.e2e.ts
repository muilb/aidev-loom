/// <reference lib="dom" />
// Kit lệnh và skill đi qua AI trên bản đóng gói (F05 R14; AC-05-30, AC-05-31, AC-05-32; T-05-57): nhờ AI đọc kit → danh sách → soạn một mục → lưu → tắt app
// → mở lại làm tiếp → kit đổi. Engine, git và DB thật; agent theo kịch bản. Kịch bản chỉ có một câu trả lời cho mỗi lần mở app.
import fs from 'node:fs';
import path from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { call, cleanupTmp, git, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const REQUEST = 'Chuyển kit của nhóm thành workflow';
const COMMAND = (name: string) => `.claude/commands/${name}.md`;
const entry = (id: string, title: string, file: string, over: object = {}) => ({ id, title, does: `Làm việc của ${id}.`, files: [file], after: [], fit: 'fit', reason: 'Đủ bước.', ...over });
const LIST = { workflows: [entry('lap-plan', 'Lập kế hoạch', COMMAND('lap-plan')), entry('ra-mat', 'Chuẩn bị ra mắt', COMMAND('ra-mat'), { after: ['lap-plan'] }), entry('don-dep', 'Dọn dẹp', COMMAND('don-dep'))] };
const YAML = ['schema: aidev/workflow@1', 'id: lap-plan', 'title: Lập kế hoạch', 'steps:', '  - id: viet', '    uses: agent', '    with: { role: assistant, profile: read-only, prompt_file: prompts/lap-plan/viet.md }', ''].join('\n');
const DRAFT = {
  yaml: YAML, prompts: [{ path: 'prompts/lap-plan/viet.md', text: 'Viết kế hoạch cho: {{session.request}}' }], why: [{ step: 'viet', reason: 'Kit chỉ có một việc.' }],
  map: [{ from: 'Viết kế hoạch', source: { path: COMMAND('lap-plan') }, to: ['viet'], note: 'Giữ nguyên.' }], added: [], fit: 'full', missing: [],
};
/** Kịch bản agent: mọi lượt của chat trả `text`, kèm một khối JSON. */
const script = (fence: string, block: object) =>
  ['schema: aidev/fake-script@1', 'steps:', '  chat:', '    text: |', '      Xong.', '', `      \`\`\`${fence}`, `      ${JSON.stringify(block)}`, '      ```', ''].join('\n');

const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true });
const list = (win: Page) => win.getByRole('group', { name: 'Workflow nên có' });
const states = (win: Page) => list(win).locator('.wf-aikit-state').allTextContents();

async function openChat(win: Page): Promise<void> {
  await win.keyboard.press('Control+1');
  await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
  await win.getByRole('list', { name: 'Chats' }).getByRole('button', { name: new RegExp(REQUEST) }).click();
}

test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

test('AC-05-30, AC-05-31, AC-05-32: AI đọc kit → soạn đúng mục đã chọn, chưa lưu gì; tắt app mở lại vẫn nhớ từng mục; kit đổi thì báo đúng file, bản đã lưu giữ nguyên', async () => {
  const p = repoWithRemote('aidev kit ai repo ', {
    'README.md': '# Repo thử\n',
    ...Object.fromEntries(['lap-plan', 'ra-mat', 'don-dep'].map((n) => [COMMAND(n), `# ${n}\n\n1. Làm việc\n`])),
    ...Object.fromEntries(Array.from({ length: 58 }, (_, i) => [`docs/muc-${i}.md`, `# Mục ${i}\n`])),
  });
  const home = tmp('aidev kit ai home ');
  const file = path.join(home, 'workflows', 'lap-plan.yaml');
  const scriptFile = path.join(tmp('aidev kit ai script '), 'kịch bản.yaml');
  let app: ElectronApplication | undefined;
  /** Mở app với câu trả lời kế tiếp của agent; app đang mở thì tắt trước. */
  const start = async (text: string): Promise<Page> => {
    await app?.close();
    fs.writeFileSync(scriptFile, text);
    const opened = await launch({ AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: scriptFile });
    app = opened.app;
    return opened.win;
  };
  try {
    let win = await start(script('aidev-workflow-kit', LIST));
    const projectId = await prepare(win, p.repo, ['assistant']);
    const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'chat', projectId, request: REQUEST });
    const idle = () => expect.poll(async () => (await call<{ waitingFor: string | null }>(win, 'session.get', { sessionId: session.id })).waitingFor, { timeout: 60_000 }).toBe('input');
    await idle();

    await test.step('61 file thì chưa gửi được; còn 3 file thì AI trả danh sách ba mục, chưa nhớ hay lưu gì', async () => {
      await openChat(win);
      await button(win, 'Nhờ AI đọc kit…').click();
      const dlg = win.getByRole('dialog', { name: 'Nhờ AI đọc kit' });
      await expect(dlg.getByText('Đã chọn 3 file.')).toBeVisible();
      const docs = dlg.getByRole('checkbox', { name: 'docs', exact: true });
      await docs.check();
      await expect(dlg.getByText('Đã chọn 61 file, tối đa 60. Hãy bỏ bớt thư mục hoặc file.')).toBeVisible();
      await expect(dlg.getByRole('button', { name: 'Gửi cho AI' })).toBeDisabled();
      await docs.uncheck();
      await dlg.getByRole('button', { name: 'Gửi cho AI' }).click();
      await expect(list(win)).toBeVisible({ timeout: 60_000 });
      await expect(button(win, 'Soạn Lập kế hoạch')).toBeEnabled();
      expect(await states(win)).toEqual(['Chưa soạn', 'Chưa soạn', 'Chưa soạn']);
      expect((await call<{ kits: unknown[] }>(win, 'workflow.kitStates', { sessionId: session.id })).kits).toEqual([]);
      await button(win, 'Bỏ qua Dọn dẹp').click();
      await expect.poll(() => states(win)).toEqual(['Chưa soạn', 'Chưa soạn', 'Đã bỏ qua']);
    });

    await test.step('tắt app rồi mở lại: còn nhớ mục đã bỏ qua; soạn mục đầu → đúng một bản nháp, chưa có file nào', async () => {
      win = await start(script('aidev-workflow', DRAFT));
      await openChat(win);
      await expect.poll(() => states(win)).toEqual(['Chưa soạn', 'Chưa soạn', 'Đã bỏ qua']);
      await button(win, 'Soạn Lập kế hoạch').click();
      await expect(button(win, 'Xem bản nháp')).toHaveCount(1, { timeout: 60_000 });
      await expect.poll(() => states(win)).toEqual(['Đang soạn', 'Chưa soạn', 'Đã bỏ qua']);
      expect(fs.existsSync(file)).toBe(false);
    });

    await test.step('đọc rồi lưu bản nháp → mục đó thành "Đã lưu"', async () => {
      await button(win, 'Xem bản nháp').click();
      await button(win, 'Mở trong ô soạn').click();
      await expect(win.getByRole('article', { name: 'Lập kế hoạch', exact: true })).toBeVisible();
      await button(win, 'Lưu').click();
      await win.getByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' }).getByRole('button', { name: 'Đã đọc, lưu' }).click();
      await expect(win.getByText('Đã lưu.', { exact: true })).toBeVisible();
      expect(fs.readFileSync(file, 'utf8')).toBe(YAML);
    });

    await test.step('kit đổi lúc app tắt: mở lại thấy đúng file đã đổi, mục đã lưu giữ nguyên; làm tiếp thì thôi báo', async () => {
      await app?.close();
      app = undefined;
      fs.appendFileSync(path.join(p.repo, COMMAND('ra-mat')), '2. Báo cả nhóm\n');
      git(p.repo, 'commit', '-qam', 'Đổi kit');
      git(p.repo, 'push', '-q');
      win = await start(script('aidev-workflow', DRAFT));
      await openChat(win);
      await expect.poll(() => states(win)).toEqual(['Đã lưu', 'Chưa soạn', 'Đã bỏ qua']);
      const changed = win.getByRole('region', { name: 'File của kit đã đổi sau khi AI đọc.' });
      await expect(changed.getByRole('listitem')).toHaveText([`${COMMAND('ra-mat')}: nội dung đã đổi`]);
      await expect(button(win, 'Soạn lại Lập kế hoạch')).toHaveCount(0);
      await changed.getByRole('button', { name: 'Làm tiếp' }).click();
      await expect(changed).toHaveCount(0);
      expect(await states(win)).toEqual(['Đã lưu', 'Chưa soạn', 'Đã bỏ qua']);
      expect(fs.readFileSync(file, 'utf8')).toBe(YAML);
      await expect(button(win, 'Soạn Chuẩn bị ra mắt')).toBeEnabled();
    });
  } finally {
    await app?.close();
  }
});
