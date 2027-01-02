/// <reference lib="dom" />
// T-05-33 trên bản đóng gói E2E, engine thật + git thật + provider giả, thư mục dữ liệu tạm: soạn workflow của tôi (F05).
// - AC-05-01: nhân bản `implement`, thêm bước check `lint`, lưu → có ở hộp thoại Session mới, nhóm "của tôi", chạy được.
// - AC-05-07: workflow của project không bị app ghi; Xuất YAML tạo file trong thư mục đã chọn, không ghi đè file đã có.
// - T-05-38: mở file prompt đang có trên đĩa, chỉ ghi đè đúng bản đã mở; workflow khác đang dùng thì lưu thành tên khác.
// - AC-05-13: sửa file ngoài app → màn theo bản mới trong ≤ 2 s; đang sửa dở thì hỏi, không ghi đè bên nào.
// Ảnh chuẩn VI / JA của màn soạn: shots.ts, sinh bằng `e2e.yml` với `update_screenshots`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { call, cleanupTmp, git, launch, prepare, repoWithRemote, sessionIds, stepStates, tmp } from './packaged.ts';
import { LANGS, SHOTS_TAG, SHOT_ARGS, setLanguage, settle, shot } from './shots.ts';

const BUILT_IN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'workflows');
const IMPLEMENT = fs.readFileSync(path.join(BUILT_IN, 'implement.yaml'), 'utf8').replaceAll('\r\n', '\n');
const REQUEST = 'E2E của tôi: thêm ok.txt';
const COPY_TITLE = 'Thực hiện một thay đổi (bản của tôi)';
const LINT = '  - id: lint\n    uses: check\n    with: { checks: [lint] }';
/** Thời hạn của AC-05-13. */
const SEEN_WITHIN = { timeout: 2_000 };

const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: thêm ok.txt"
  code:
    - text: "E2E đã thêm ok.txt"
      files: { ok.txt: "ok\\n" }
`;
const CHECKS = 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n  lint: { run: "git --version", timeout: 60 }\n';

const MINE = `# Ghi chú của tôi
schema: aidev/workflow@1
id: cua-toi
title: Bản của tôi
steps:
  - id: soat
    uses: agent
    with: { role: assistant, profile: read-only, prompt_file: prompts/soat.md }
  - id: duyet
    uses: approval
    with: { title: Duyệt }
`;

const REPO_FILE = '.aidev/workflows/xem.yaml';
const REPO_WORKFLOW = `# Của nhóm
schema: aidev/workflow@1
id: xem-repo
title: Xem repo
steps:
  - id: xem
    uses: agent
    with: { role: assistant, profile: read-only, prompt_file: prompts/xem.md }
`;
const REPO_PROMPT = 'Đọc README rồi tóm tắt.\n';

const read = (...at: string[]) => fs.readFileSync(path.join(...at), 'utf8');
/** Lưu một bản chưa được xác nhận: phải xem hết chữ sẽ lưu rồi mới ghi (F05 R2b, INV-21). */
async function saveAfterReading(win: Page, shown: string): Promise<void> {
  await button(win, 'Lưu').click();
  const ask = win.getByRole('alertdialog', { name: 'Xác nhận và lưu workflow này?' });
  await expect(ask).toContainText(shown);
  await button(ask, 'Đã đọc, lưu').click();
  await expect(ask).toHaveCount(0);
}
/** Mọi file dưới `dir`, đường dẫn tương đối với `/`. */
const filesIn = (dir: string) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort();

/** `<AIDEV_HOME>/workflows` có sẵn workflow `cua-toi`. */
function homeWithMine(prefix: string): { home: string; file: string } {
  const home = tmp(prefix);
  const dir = path.join(home, 'workflows');
  fs.mkdirSync(path.join(dir, 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'cua-toi.yaml'), MINE);
  fs.writeFileSync(path.join(dir, 'prompts', 'soat.md'), 'Đọc kỹ thay đổi.\n');
  return { home, file: path.join(dir, 'cua-toi.yaml') };
}

/** Hộp chọn thư mục của hệ điều hành không điều khiển được: trả thẳng `dir`. */
const pickFolderAnswers = (app: ElectronApplication, dir: string) =>
  app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, dir);

const button = (win: Page | Locator, name: string | RegExp) => win.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
const article = (win: Page, title: string) => win.getByRole('article', { name: title, exact: true });
/** Ô soạn của tab đang mở (CodeMirror trong shadow root). */
const editor = (win: Page) => win.locator('[role=tabpanel]:visible .cm-content');
const previewIds = (win: Page) => win.getByRole('table', { name: 'Các bước', exact: true }).locator('[data-step]').evaluateAll((els) => els.map((e) => e.getAttribute('data-step')));

async function openWorkflow(win: Page, name: RegExp): Promise<void> {
  await win.keyboard.press('Control+2');
  await win.locator('.shell-sidebar').getByRole('button', { name }).click();
}

/** Con trỏ tới cuối dòng `line` (từ 1) chỉ bằng bàn phím: ô soạn chỉ dựng các dòng đang thấy. */
async function toLineEnd(win: Page, line: number): Promise<void> {
  await editor(win).click();
  await win.keyboard.press('Control+Home');
  for (let i = 1; i < line; i++) await win.keyboard.press('ArrowDown');
  await win.keyboard.press('End');
}
const lineOf = (yaml: string, text: string) => {
  const at = yaml.split('\n').findIndex((l) => l.includes(text));
  expect(at, `không có dòng ${text}`).toBeGreaterThanOrEqual(0);
  return at + 1;
};

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; worktree và check thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-05-01: nhân bản implement, thêm bước check lint, lưu → có trong nhóm "của tôi" của hộp thoại Session mới và chạy được', async () => {
  const p = repoWithRemote('aidev wf edit ', { '.aidev/checks.yaml': CHECKS, 'a.ts': 'export const a = 1;\n' });
  const script = path.join(tmp('aidev wf edit script '), 'kịch bản.yaml');
  fs.writeFileSync(script, SCRIPT);
  const home = tmp('aidev wf edit home ');
  const { app, win } = await launch({ AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: script });
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    await openWorkflow(win, /^Thực hiện một thay đổi(?!,)/);
    await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);
    await button(win, 'Nhân bản').click();
    await expect(article(win, COPY_TITLE)).toBeVisible();
    // Chưa lưu thì chưa có file nào.
    expect(fs.existsSync(path.join(home, 'workflows', 'implement-2.yaml'))).toBe(false);

    await toLineEnd(win, lineOf(IMPLEMENT, 'on_fail: { goto: code'));
    await win.keyboard.insertText(`\n${LINT}`);
    await expect.poll(() => previewIds(win)).toEqual(['plan', 'approve-plan', 'code', 'commit', 'test', 'lint', 'approve', 'policy', 'pr', 'ghi-nho']);
    await expect(button(win, /lỗi/)).toHaveCount(0);
    await button(win, 'Lưu').click();
    await expect(win.getByText('Đã lưu.', { exact: true })).toBeVisible();

    // Chỉ `id`, tiêu đề, đường dẫn prompt và bước mới khác bản gốc: chú thích và cách viết giữ nguyên.
    const saved = read(home, 'workflows', 'implement-2.yaml');
    const expected = IMPLEMENT.replace('id: implement\n', 'id: implement-2\n').replace('title: Thực hiện một thay đổi\n', `title: ${COPY_TITLE}\n`)
      .replaceAll('prompt_file: prompts/', 'prompt_file: prompts/implement-2/').replace(/(on_fail: \{ goto: code.*)/, `$1\n${LINT}`);
    expect(saved.replaceAll('\r\n', '\n')).toBe(expected);
    expect(filesIn(path.join(home, 'workflows'))).toEqual(['implement-2.yaml', 'prompts/implement-2/ghi-nho.md', 'prompts/implement-2/implement.md', 'prompts/implement-2/plan.md']);

    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('region', { name: 'của tôi', exact: true }).getByRole('radio', { name: /bản của tôi/ }).check();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(REQUEST);
    // Lưu trong app thì chạy được ngay, không phải xác nhận.
    const start = button(dlg, /^Bắt đầu/);
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();
    await expect(dlg).toBeHidden();
    await expect(win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' })).toBeVisible({ timeout: 120_000 });
    const [sessionId = ''] = await sessionIds(win, projectId);
    expect(await call(win, 'session.get', { sessionId })).toMatchObject({ workflow: { id: 'implement-2', source: 'user' }, currentStepId: 'approve' });
    expect(await stepStates(win, sessionId)).toMatchObject({ plan: 'passed', code: 'passed', commit: 'passed', test: 'passed', lint: 'passed' });
  } finally {
    await app.close();
  }
});

test('AC-05-07: workflow của project chỉ đọc, không bị ghi; Xuất YAML tạo file ở thư mục đã chọn, có file trùng tên thì không ghi gì', async () => {
  const p = repoWithRemote('aidev wf export ', { [REPO_FILE]: REPO_WORKFLOW, '.aidev/workflows/prompts/xem.md': REPO_PROMPT, '.aidev/checks.yaml': CHECKS });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev wf export home ') });
  try {
    const projectId = await prepare(win, p.repo, []);
    await win.keyboard.press('Control+2');
    await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);
    await openWorkflow(win, /^Xem repo/);
    await expect(article(win, 'Xem repo')).toBeVisible();
    await expect(editor(win)).toHaveCount(0);
    await expect(button(win, /^(Lưu|Xoá)$/)).toHaveCount(0);

    const out = tmp('aidev wf export ra ');
    await pickFolderAnswers(app, out);
    await button(win, 'Xuất YAML').click();
    const status = article(win, 'Xem repo').locator('.wf-export');
    await expect(status).toContainText('Đã tạo 2 file trong');
    expect(filesIn(out)).toEqual(['prompts/xem.md', 'xem-repo.yaml']);
    expect(read(out, 'xem-repo.yaml')).toBe(REPO_WORKFLOW);
    expect(read(out, 'prompts', 'xem.md')).toBe(REPO_PROMPT);

    // Người dùng đã sửa một file vừa xuất: xuất lần nữa không đụng vào nó.
    fs.writeFileSync(path.join(out, 'xem-repo.yaml'), 'đã sửa tay\n');
    await button(win, 'Xuất YAML').click();
    await expect(status).toContainText('Chưa xuất gì: thư mục này đã có file cùng tên.');
    expect(read(out, 'xem-repo.yaml')).toBe('đã sửa tay\n');

    // Chỉ trùng file workflow thì file prompt cũng không được tạo.
    const half = tmp('aidev wf export nua ');
    fs.writeFileSync(path.join(half, 'xem-repo.yaml'), 'của người khác\n');
    await pickFolderAnswers(app, half);
    await button(win, 'Xuất YAML').click();
    await expect(status).toContainText('xem-repo.yaml');
    expect(filesIn(half)).toEqual(['xem-repo.yaml']);
    expect(read(half, 'xem-repo.yaml')).toBe('của người khác\n');

    // Nhân bản chỉ tạo bản nháp trong app: repo không đổi gì.
    await button(win, 'Nhân bản').click();
    const copy = article(win, 'Xem repo (bản của tôi)');
    await expect(copy).toBeVisible();
    // Kể tên file prompt chép từ project; mở xem thì tab hết dấu và hết dòng nhắc.
    const file = 'prompts/xem-repo-2/xem.md';
    await expect(copy.getByText('Bản sao có 1 file prompt chép từ project:')).toBeVisible();
    await expect(copy.getByRole('listitem').filter({ hasText: file })).toBeVisible();
    await expect(copy.getByRole('tab', { name: /chưa xem/ })).toHaveCount(1);
    await button(copy, `Mở ${file}`).click();
    await expect(editor(win)).toContainText(REPO_PROMPT.trim());
    await expect(copy.getByText(/chưa (mở )?xem/)).toHaveCount(0);
    expect(git(p.repo, 'status', '--porcelain')).toBe('');
  } finally {
    await app.close();
  }
});

/** Đoạn chữ ngay trước con trỏ, theo trình duyệt. */
const beforeCaret = (win: Page) =>
  editor(win).evaluate((el) => {
    const at = (el.getRootNode() as ShadowRoot & { getSelection(): Selection | null }).getSelection();
    return at?.anchorNode?.textContent?.slice(0, at.anchorOffset) ?? '';
  });

/** Tab từ chỗ đang đứng tới ô soạn, như người dùng bàn phím. */
async function tabInto(win: Page): Promise<void> {
  const inside = () => editor(win).evaluate((el) => (el.getRootNode() as ShadowRoot).activeElement === el);
  for (let i = 0; i < 80 && !(await inside()); i++) await win.keyboard.press('Tab');
  expect(await inside()).toBe(true);
}

test('AC-16-06: đang sửa workflow, chuyển sang Sessions rồi quay lại → chữ chưa lưu còn nguyên, con trỏ ở đúng chỗ cũ', async () => {
  const { home, file } = homeWithMine('aidev wf roi man home ');
  const { app, win } = await launch({ AIDEV_HOME: home });
  try {
    await setLanguage(win, 'vi');
    await openWorkflow(win, /^Bản của tôi/);
    await expect(editor(win)).toContainText('title: Bản của tôi');
    await toLineEnd(win, lineOf(MINE, 'title:'));
    await win.keyboard.insertText(' đang');

    await win.keyboard.press('Control+1');
    await expect(editor(win)).toHaveCount(0);
    // Trình duyệt rút focus khỏi ô vừa ẩn ở khung hình kế tiếp; máy bấm phím nhanh hơn thế, người thì không.
    await expect.poll(() => win.evaluate(() => document.activeElement === document.body)).toBe(true);
    await win.keyboard.press('Control+2');
    await expect(editor(win)).toContainText('title: Bản của tôi đang');
    // Vào lại ô bằng bàn phím, không bấm chuột: chữ gõ tiếp phải nối vào chỗ con trỏ đứng trước khi rời màn.
    await tabInto(win);
    // Ô đặt lại con trỏ ngay sau khi nhận focus, chậm hơn máy gõ vài ms: đợi nó về chỗ cũ.
    await expect.poll(() => beforeCaret(win)).toBe('Bản của tôi đang');
    await win.keyboard.insertText(' sửa');
    await expect(editor(win)).toContainText('title: Bản của tôi đang sửa');
    expect(fs.readFileSync(file, 'utf8')).toBe(MINE);
  } finally {
    await app.close();
  }
});

test('AC-05-13: sửa file bằng chương trình khác → theo bản mới trong 2 giây; đang sửa dở thì hỏi, không ghi đè bên nào', async () => {
  const { home, file } = homeWithMine('aidev wf disk home ');
  const { app, win } = await launch({ AIDEV_HOME: home });
  try {
    await setLanguage(win, 'vi');
    await openWorkflow(win, /^Bản của tôi/);
    await expect(editor(win)).toContainText('title: Bản của tôi');
    await expect.poll(() => previewIds(win)).toEqual(['soat', 'duyet']);

    // Chưa sửa gì trong app: nạp bản mới và kiểm lại.
    const v2 = MINE.replace('title: Bản của tôi', 'title: Sửa ngoài').replace('id: duyet', 'id: chot');
    fs.writeFileSync(file, v2);
    await expect.poll(() => previewIds(win), SEEN_WITHIN).toEqual(['soat', 'chot']);
    await expect(article(win, 'Sửa ngoài')).toBeVisible();
    await expect(win.getByText('File vừa đổi ngoài màn soạn. Đã nạp bản mới.')).toBeVisible();

    // Đang sửa dở: hỏi trong 2 giây, hai bên giữ nguyên.
    await toLineEnd(win, lineOf(v2, 'title:'));
    await win.keyboard.type(' của tôi');
    await expect(win.getByText('chưa lưu', { exact: true }).first()).toBeVisible();
    const v3 = v2.replace('title: Sửa ngoài', 'title: Sửa ngoài lần hai');
    fs.writeFileSync(file, v3);
    const box = win.getByRole('region', { name: 'File đã đổi ngoài màn soạn' });
    await expect(box).toBeVisible(SEEN_WITHIN);
    await expect(editor(win)).toContainText('title: Sửa ngoài của tôi');
    expect(read(file)).toBe(v3);

    // Giữ bản đang sửa rồi Lưu: ghi đè đúng bản vừa thấy.
    await button(box, 'Giữ bản đang sửa').click();
    await expect(box).toBeHidden();
    await saveAfterReading(win, 'title: Sửa ngoài của tôi');
    await expect(win.getByText('Đã lưu.', { exact: true })).toBeVisible();
    expect(read(file)).toBe(v2.replace('title: Sửa ngoài', 'title: Sửa ngoài của tôi'));

    // Lần sau thì tải bản trên đĩa: bỏ phần đang sửa.
    await toLineEnd(win, lineOf(v2, 'title:'));
    await win.keyboard.type(' x');
    fs.writeFileSync(file, MINE);
    await expect(box).toBeVisible(SEEN_WITHIN);
    await button(box, 'Tải bản trên đĩa').click();
    await expect(article(win, 'Bản của tôi')).toBeVisible();
    await expect(win.getByText('chưa lưu', { exact: true })).toHaveCount(0);
    await expect.poll(() => previewIds(win)).toEqual(['soat', 'duyet']);
    expect(read(file)).toBe(MINE);

    // File bị sửa hỏng: ra khỏi danh sách dùng được, kèm lý do; sửa lại thì có lại.
    const skipped = win.getByText(/1 file workflow bị bỏ qua/);
    fs.writeFileSync(file, MINE.replace('uses: approval', 'uses: aproval'));
    await expect(skipped).toBeVisible(SEEN_WITHIN);
    fs.writeFileSync(file, MINE);
    await expect(skipped).toHaveCount(0, SEEN_WITHIN);
    await expect(win.locator('.shell-sidebar').getByRole('button', { name: /^Bản của tôi/ })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('T-05-38: trỏ tới file prompt đang có trên đĩa → mở, chỉ ghi đè đúng bản đã mở; workflow khác đang dùng thì mang chữ sang tên khác', async () => {
  const { home, file } = homeWithMine('aidev wf prompt home ');
  const dir = path.join(home, 'workflows');
  const loose = path.join(dir, 'prompts', 'co-san.md');
  fs.writeFileSync(loose, 'Có sẵn.\n');
  fs.writeFileSync(path.join(dir, 'khac.yaml'), MINE.replace('id: cua-toi', 'id: khac').replace('title: Bản của tôi', 'title: Bản khác').replace('soat.md', 'chung.md'));
  fs.writeFileSync(path.join(dir, 'prompts', 'chung.md'), 'Dùng chung.\n');
  const { app, win } = await launch({ AIDEV_HOME: home });
  /** Gõ lại tên file ở dòng `prompt_file`. */
  const pointTo = async (from: string, to: string) => {
    await win.getByRole('tab', { name: 'Workflow', exact: true }).click();
    await toLineEnd(win, lineOf(MINE, 'prompt_file'));
    for (let i = 0; i < `${from} }`.length; i++) await win.keyboard.press('Backspace');
    await win.keyboard.insertText(`${to} }`);
    await win.getByRole('tab', { name: new RegExp(`^${to.replace('.', '\\.')}`) }).click();
  };
  try {
    await setLanguage(win, 'vi');
    await openWorkflow(win, /^Bản của tôi/);
    await expect(editor(win)).toContainText('title: Bản của tôi');
    await pointTo('soat.md', 'co-san.md');
    await expect(editor(win)).toContainText('Có sẵn.');
    await expect(win.getByText('File này đang có trên đĩa.')).toBeVisible();
    await toLineEnd(win, 1);
    await win.keyboard.type(' Của tôi.');

    // File đổi sau khi mở: không ghi đè, chọn giữ chữ của mình thì lần sau mới ghi.
    fs.writeFileSync(loose, 'Người khác sửa.\n');
    await button(win, 'Lưu').click();
    const box = win.getByRole('region', { name: 'File prompt đã đổi trên đĩa' });
    await expect(box).toBeVisible();
    // Báo file đã đổi trước, chưa hỏi xác nhận.
    await expect(win.getByRole('alertdialog')).toHaveCount(0);
    expect([read(loose), read(file)]).toEqual(['Người khác sửa.\n', MINE]);
    await button(box, 'Giữ chữ của tôi').click();
    await expect(box).toHaveCount(0);
    await saveAfterReading(win, 'Có sẵn. Của tôi.');
    await expect(win.getByText('Đã lưu.', { exact: true })).toBeVisible();
    expect(read(loose)).toBe('Có sẵn. Của tôi.\n');

    // File của workflow khác: chỉ đọc, mang chữ sang tên khác.
    await pointTo('co-san.md', 'chung.md');
    const shared = win.getByRole('region', { name: 'File prompt đang được dùng ở workflow khác' });
    await expect(shared).toContainText('khac');
    await button(shared, 'Lưu thành file tên khác').click();
    await expect(win.getByRole('tab', { name: /^chung-2\.md/ })).toHaveAttribute('aria-selected', 'true');
    await toLineEnd(win, 1);
    await win.keyboard.type(' Riêng.');
    await button(win, 'Lưu').click();
    await expect.poll(() => read(file)).toBe(MINE.replace('soat.md', 'chung-2.md'));
    expect([read(dir, 'prompts', 'chung-2.md'), read(dir, 'prompts', 'chung.md')]).toEqual(['Dùng chung. Riêng.\n', 'Dùng chung.\n']);
  } finally {
    await app.close();
  }
});

const TEXT = {
  vi: { dry: 'Chạy thử', run: 'Chạy', load: 'Tải bản trên đĩa', workflow: 'Workflow' },
  ja: { dry: '試し実行', run: '実行', load: 'ディスク上の版を読み込む', workflow: 'ワークフロー' },
} as const;

test('T-05-33: ảnh màn soạn VI / JA: có lỗi, chạy thử, hỏi khi file đổi; chọn lỗi từ tab prompt thì về đúng dòng YAML', { tag: SHOTS_TAG }, async () => {
  const { home, file } = homeWithMine('aidev wf shots home ');
  const { app, win } = await launch({ AIDEV_HOME: home }, SHOT_ARGS);
  try {
    for (const lang of LANGS) {
      const t = TEXT[lang];
      fs.writeFileSync(file, MINE);
      await setLanguage(win, lang);
      await openWorkflow(win, /^Bản của tôi/);
      await expect(editor(win)).toContainText('title: Bản của tôi');
      await toLineEnd(win, lineOf(MINE, 'uses: approval'));
      await win.keyboard.type('x');
      const issues = win.locator('.code-issues-bar button');
      await expect(issues).toBeVisible();
      await win.getByRole('tab', { name: /soat\.md/ }).click();
      await issues.click();
      await win.locator('.code-issue').first().click();
      await expect(win.getByRole('tab', { name: t.workflow, exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(editor(win)).toBeFocused();
      await expect(win.locator('.cm-activeLine:visible')).toContainText('uses: approvalx');
      await issues.focus();
      await shot(win, lang, 'workflow-edit-issue');

      await editor(win).focus();
      await win.keyboard.press('End');
      await win.keyboard.press('Backspace');
      await expect(issues).toHaveCount(0);
      await button(win, t.dry).click();
      await button(win, t.run).click();
      await expect(win.locator('.wf-dry-scroll')).toBeVisible();
      await shot(win, lang, 'workflow-dry-run');
      await button(win, t.dry).click();

      await toLineEnd(win, lineOf(MINE, 'title:'));
      await win.keyboard.type(' 2');
      fs.writeFileSync(file, MINE.replace('title: Bản của tôi', 'title: Sửa ngoài'));
      await button(win, t.load).focus();
      await shot(win, lang, 'workflow-disk-change');
      await button(win, t.load).click();
    }
  } finally {
    await app.close();
  }
});

test('F05 R2: ảnh bản sao chép từ project, nền sáng và tối, VI / JA (chỉ để xem ở artifact `e2e-screens`, không so ảnh chuẩn)', async () => {
  const p = repoWithRemote('aidev wf copy ', { [REPO_FILE]: REPO_WORKFLOW, '.aidev/workflows/prompts/xem.md': REPO_PROMPT, '.aidev/checks.yaml': CHECKS });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev wf copy home ') }, SHOT_ARGS);
  const label = {
    vi: { project: 'Project của màn này', duplicate: 'Nhân bản', group: /^project:/ },
    ja: { project: 'この画面のプロジェクト', duplicate: '複製', group: /^プロジェクト:/ },
  };
  try {
    const projectId = await prepare(win, p.repo, []);
    await call(win, 'settings.update', { general: { theme: 'system' } });
    for (const lang of LANGS) {
      await setLanguage(win, lang);
      const t = label[lang];
      await win.keyboard.press('Control+2');
      await win.getByRole('combobox', { name: t.project }).selectOption(projectId);
      await win.locator('.shell-sidebar').getByRole('region', { name: t.group }).getByRole('button', { name: /^Xem repo/ }).click();
      await expect(article(win, 'Xem repo')).toBeVisible();
      await button(win, t.duplicate).click();
      await expect(win.getByRole('tab')).toHaveCount(2);
      for (const colorScheme of ['light', 'dark'] as const) {
        await win.emulateMedia({ colorScheme });
        await expect(win.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await settle(win);
        const name = `${lang}-workflow-copied-${colorScheme}.png`;
        await win.screenshot({ path: path.join(test.info().project.outputDir, 'screens', path.basename(test.info().file), name), animations: 'disabled', caret: 'hide' });
      }
      await win.emulateMedia({ colorScheme: 'light' });
    }
  } finally {
    await app.close();
  }
});
