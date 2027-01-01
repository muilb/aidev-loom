// T-05-06 trên bản đóng gói E2E, engine thật + git thật: màn Workflows với repo có `.aidev/workflows/` gồm một workflow
// mới (`release-notes`) và một bản ghi đè built-in `implement` (chép `workflows/implement.yaml` của app, đổi tiêu đề và
// `max_attempts` để phân biệt). Màn hiện nhóm built-in và nhóm project, nhãn "ghi đè" ở cả hai dòng `implement`; Xem trước
// của `implement` có `test` ghi "trượt thì quay lại code" và bước `policy` tự chèn hiện mờ (viền đứt, chữ nhạt, kèm chữ "tự chèn"); workflow
// built-in và project chỉ đọc: có Nhân bản, không có Lưu / Xoá (F05 R2, AC-05-09; T-05-28). Không chụp ảnh chuẩn (ảnh màn Workflows thuộc phase1-exit.e2e.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const BUILT_IN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'workflows');
const read = (rel: string) => fs.readFileSync(path.join(BUILT_IN, rel), 'utf8');
const DIR = '.aidev/workflows/';

const BUILT_IN_TITLE = 'Thực hiện một thay đổi';
const OVERRIDE_TITLE = 'Thực hiện một thay đổi (bản của repo)';
const NEW_TITLE = 'Ghi chú phát hành';
const PROJECT = 'repo e2e';

const RELEASE_NOTES = `schema: aidev/workflow@1
id: release-notes
title: ${NEW_TITLE}
description: Đọc lịch sử commit rồi viết ghi chú phát hành
workspace: worktree
steps:
  - id: gom-commit
    uses: agent
    with: { role: assistant, profile: read-only, prompt_file: prompts/release-notes.md }
`;

/** `implement` của repo: như built-in, đổi tiêu đề và `test` thử lại tối đa 2 lần thay vì 3. */
function overrideImplement(): string {
  const src = read('implement.yaml');
  const yaml = src.replace(`title: ${BUILT_IN_TITLE}`, `title: ${OVERRIDE_TITLE}`).replace('max_attempts: 3', 'max_attempts: 2');
  expect(yaml).not.toContain('max_attempts: 3');
  expect(yaml).toContain(`title: ${OVERRIDE_TITLE}`);
  return yaml;
}

function repoFiles(): Record<string, string> {
  return {
    'README.md': '# e2e\n',
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
    [`${DIR}implement.yaml`]: overrideImplement(),
    [`${DIR}prompts/plan.md`]: read('prompts/plan.md'),
    [`${DIR}prompts/implement.md`]: read('prompts/implement.md'),
    [`${DIR}prompts/ghi-nho.md`]: read('prompts/ghi-nho.md'),
    [`${DIR}release-notes.yaml`]: RELEASE_NOTES,
    [`${DIR}prompts/release-notes.md`]: 'Tóm tắt các commit từ bản phát hành trước.\n',
  };
}

const steps = (win: Page): Locator => win.getByRole('table', { name: 'Các bước' });
const stepItem = (win: Page, i: number): Locator => steps(win).locator('tbody tr').nth(i);

test.afterAll(cleanupTmp);
// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev.
test.describe.configure({ timeout: 180_000 });

test('F05 R1, R2, AC-05-09: màn Workflows hiện nhóm built-in và project, "ghi đè" ở cả hai dòng; Xem trước implement có test ghi trượt thì quay lại code, policy tự chèn mờ; chỉ đọc: có Nhân bản, không có Lưu / Xoá', async () => {
  const p = repoWithRemote('aidev wf screen ', repoFiles());
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev wf screen home ') });
  try {
    const projectId = await prepare(win, p.repo, []);
    await win.keyboard.press('Control+2');
    await expect(win.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible();
    await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);

    // Danh sách: hai nhóm theo nguồn (F05 R1).
    const builtIn = win.getByRole('region', { name: 'built-in', exact: true });
    const project = win.getByRole('region', { name: `project:${PROJECT}`, exact: true });
    await expect(builtIn).toBeVisible();
    await expect(project).toBeVisible();
    await expect(project.getByText(/file workflow bị bỏ qua/)).toHaveCount(0);

    // Cặp ghi đè: nhãn "ghi đè" ở cả hai dòng, bản project dùng thay, bản built-in bị che.
    const projImpl = project.getByRole('button', { name: new RegExp(OVERRIDE_TITLE.replace(/[()]/g, '\\$&')) });
    const builtInImpl = builtIn.getByRole('button', { name: new RegExp(`^${BUILT_IN_TITLE}(?!,)`) });
    await expect(projImpl).toContainText('ghi đè');
    await expect(projImpl).toContainText('Dùng thay bản built-in cùng id.');
    await expect(builtInImpl).toContainText('ghi đè');
    await expect(builtInImpl).toContainText(`Không dùng: bản project:${PROJECT} cùng id được dùng thay.`);
    await expect(builtIn.getByRole('button', { name: /^Chat/ })).toBeVisible();

    // Workflow mới của project: không có nhãn ghi đè.
    const newRow = project.getByRole('button', { name: new RegExp(NEW_TITLE) });
    await expect(newRow).toBeVisible();
    await expect(newRow).toContainText('release-notes');
    await expect(newRow).not.toContainText('ghi đè');

    // Xem trước `implement` của project (AC-05-09): 9 bước, `test` ghi "trượt thì quay lại code" tối đa 2 lần, `policy` tự chèn ngay trước `pr`.
    await projImpl.click();
    await expect(win.getByRole('heading', { level: 2, name: OVERRIDE_TITLE })).toBeVisible();
    await expect(steps(win).locator('tbody tr')).toHaveCount(9);
    const ids = ['plan', 'approve-plan', 'code', 'commit', 'test', 'approve', 'policy', 'pr', 'ghi-nho'];
    for (const [i, id] of ids.entries()) await expect(stepItem(win, i)).toContainText(id);
    await expect(stepItem(win, 1)).toContainText('Chỉ chạy khi params.approvePlan');
    const testStep = stepItem(win, 4);
    await expect(testStep).toContainText('trượt thì quay lại code · tối đa 2 lần');
    const policy = stepItem(win, 6);
    const pr = stepItem(win, 7);
    await expect(policy.getByText('tự chèn', { exact: true })).toBeVisible();
    await expect(pr).not.toContainText('tự chèn');
    // "Mờ" không chỉ bằng màu (NFR-09): nhãn viền đứt + chữ nhạt hơn bước thường.
    await expect(policy.getByText('tự chèn', { exact: true })).toHaveCSS('border-top-style', 'dashed');
    const color = (l: Locator) => l.evaluate((el) => getComputedStyle(el).color);
    expect(await color(policy)).not.toBe(await color(pr));
    await expect(win.getByText('Bước tự chèn do app thêm khi chạy, không tính vào số bước của workflow.')).toBeVisible();

    // Dòng built-in bị che vẫn xem trước được, đúng bản built-in (tối đa 3 lần).
    await builtInImpl.click();
    await expect(win.getByRole('heading', { level: 2, name: BUILT_IN_TITLE, exact: true })).toBeVisible();
    await expect(stepItem(win, 4)).toContainText('tối đa 3 lần');
    await expect(stepItem(win, 6)).toContainText('tự chèn');

    // Workflow mới của project xem trước được.
    await newRow.click();
    await expect(win.getByRole('heading', { level: 2, name: NEW_TITLE })).toBeVisible();
    await expect(steps(win).locator('tbody tr')).toHaveCount(1);
    await expect(stepItem(win, 0)).toContainText('gom-commit');

    // Workflow của project chỉ đọc (F05 R2, R3): sửa thì phải Nhân bản, app không ghi vào repo.
    await expect(win.getByRole('button', { name: 'Nhân bản', exact: true })).toHaveCount(1);
    await expect(win.getByRole('button', { name: /^(Lưu|Xoá)$/ })).toHaveCount(0);
  } finally {
    await app.close();
  }
});
