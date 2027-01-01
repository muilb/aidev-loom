/// <reference lib="dom" />
// T-12-42 (a), (b): cấu hình nhóm trên bản đóng gói E2E, engine thật + git thật, remote là repo bare cục bộ (plan F10 Q8).
// (a) AC-12-25, INV-21: đồng đội đẩy commit đổi lệnh check `unit` lên remote → dev bấm Fetch lại → badge "Cần tin cậy lại",
//     tạo session bị chặn (`trust_required` ở engine, nút Bắt đầu tắt ở hộp thoại), màn tin cậy lại hiện lệnh cũ / mới và
//     tác giả; tin cậy → tạo được, có event `trust_granted`.
// (b) AC-12-26: `.aidev/project.yaml` của bản nhóm có `restrict.decisions: deny`, branch local đã xoá file → ô bật Jev ở tab
//     Agent bị khoá kèm nhãn "Nhóm quy định", engine từ chối bật (`team_restricted`).
// Chuẩn bị (vai trò → provider giả, tin cậy lần đầu) gọi API như project-workflow.e2e.ts; phần của AC đi qua UI.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { call, callError, cleanupTmp, git, launch, openProjectTab, prepare, repoWithRemote, sessionIds, tmp } from './packaged.ts';

const NAME = 'repo e2e';
const OLD_RUN = 'git --version';
const NEW_RUN = 'git status --short';
const TEAMMATE = 'Đồng đội E2E <teammate@example.test>';
const checks = (run: string) => `schema: aidev/checks@1\nchecks:\n  unit: { run: "${run}", timeout: 60 }\n`;

type ProjectView = { project: { id: string; trust: { state: string }; settings: { decisions: { mode: string } } } };
const projectOf = async (win: Page, projectId: string) =>
  (await call<{ items: ProjectView[] }>(win, 'projects.list', {})).items.find((i) => i.project.id === projectId)?.project;

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; fetch + worktree thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });

test.afterAll(cleanupTmp);

test('AC-12-25, INV-21: đồng đội đổi lệnh check trên remote → Fetch lại → badge, tạo session lỗi, màn tin cậy lại có lệnh cũ / mới + tác giả; tin cậy → tạo được, có trust_granted', async () => {
  const p = repoWithRemote('aidev retrust ', { '.aidev/checks.yaml': checks(OLD_RUN), 'README.md': '# e2e\n' });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev retrust home ') });
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);

    // Đồng đội: clone remote, đổi `run` của `unit`, đẩy lên `main` của remote.
    const mate = path.join(tmp('aidev mate '), 'mate');
    git(path.dirname(mate), 'clone', '-q', p.bare, mate);
    fs.writeFileSync(path.join(mate, '.aidev', 'checks.yaml'), checks(NEW_RUN));
    git(mate, '-c', 'user.name=Đồng đội E2E', '-c', 'user.email=teammate@example.test', 'commit', '-q', '-am', 'đổi lệnh unit');
    git(mate, 'push', '-q', 'origin', 'main');

    // Dev: Projects › Tổng quan › Fetch lại → badge "Cần tin cậy lại" (F12 R2b, R22).
    await openProjectTab(win, NAME, 'Tổng quan');
    await win.getByRole('button', { name: 'Fetch lại' }).click();
    await expect(win.getByText('Đã fetch.')).toBeVisible({ timeout: 60_000 });
    await expect(win.getByRole('button', { name: `${NAME}: Cần tin cậy lại — mở để xử lý` }).first()).toBeVisible();
    expect((await projectOf(win, projectId))?.trust.state).toBe('needs_retrust');

    // Engine chặn tạo session (cổng INV-21), không tạo gì.
    expect(await callError(win, 'session.create', { workflowId: 'implement', projectId, request: 'E2E tin cậy lại' })).toMatchObject({ code: 'trust_required' });
    expect(await sessionIds(win, projectId)).toEqual([]);

    // Hộp thoại Session mới: nút Bắt đầu tắt, lý do tin cậy lại, nút mở màn tin cậy.
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: /^Thực hiện một thay đổi(?!,)/ }).check();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill('E2E tin cậy lại');
    await expect(dlg.getByRole('button', { name: 'Bắt đầu' })).toHaveAttribute('aria-disabled', 'true');
    await expect(dlg.getByText('Project cần tin cậy lại trước khi chạy.')).toBeVisible();
    await dlg.getByRole('button', { name: 'Mở màn tin cậy' }).click();
    await expect(dlg).toBeHidden();

    // Màn tin cậy lại: lệnh cũ → mới, file, tác giả commit gần nhất; phải đánh dấu đã đọc mới tin cậy được.
    const trust = win.getByRole('region', { name: 'Tin cậy' });
    const changed = trust.getByRole('region', { name: 'Đổi (1)' });
    await expect(changed).toBeVisible({ timeout: 30_000 });
    await expect(changed).toContainText(OLD_RUN);
    await expect(changed).toContainText(NEW_RUN);
    await expect(changed).toContainText('.aidev/checks.yaml');
    await expect(changed).toContainText(TEAMMATE);
    const button = trust.getByRole('button', { name: 'Tin cậy project này' });
    await expect(button).toBeDisabled();
    await trust.getByRole('checkbox', { name: 'Tôi đã đọc hết các lệnh trên' }).check();
    await button.click();
    await expect(win.getByText('Đã tin cậy', { exact: true }).first()).toBeVisible();
    expect((await projectOf(win, projectId))?.trust.state).toBe('trusted');
    await expect(win.getByRole('button', { name: `${NAME}: Cần tin cậy lại — mở để xử lý` })).toHaveCount(0);

    // Event `trust_granted` của lần tin cậy lại (lần đầu ở bước chuẩn bị), actor là người dùng.
    type Audit = { items: { type: string; actor: string }[] };
    const granted = await call<Audit>(win, 'audit.list', { filter: { projectId, types: ['trust_granted'] } });
    expect(granted.items.map((e) => [e.type, e.actor])).toEqual([['trust_granted', 'user'], ['trust_granted', 'user']]);

    // Tin cậy xong → tạo được từ UI.
    await win.keyboard.press('Control+N');
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: /^Thực hiện một thay đổi(?!,)/ }).check();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill('E2E tin cậy lại');
    const start = dlg.getByRole('button', { name: 'Bắt đầu' });
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();
    await expect(dlg).toBeHidden();
    await expect.poll(() => sessionIds(win, projectId), { timeout: 30_000 }).toHaveLength(1);
    const [sessionId] = await sessionIds(win, projectId);
    // Session không phải đối tượng của test: huỷ để đóng app không phải chờ bước đang chạy.
    await callError(win, 'session.cancel', { sessionId });
  } finally {
    await app.close();
  }
});

test('AC-12-26: bản nhóm trên origin có restrict.decisions: deny, branch local xoá file → ô bật Jev khoá, nhãn "Nhóm quy định"; engine từ chối bật', async () => {
  const p = repoWithRemote('aidev team jev ', {
    '.aidev/project.yaml': 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n',
    'README.md': '# e2e\n',
  });
  // Branch local `main` xoá file ràng buộc (không đẩy): ràng buộc của bản nhóm vẫn áp (02 §3.9, hợp hai bản).
  git(p.repo, 'rm', '-q', '.aidev/project.yaml');
  git(p.repo, 'commit', '-q', '-m', 'bỏ ràng buộc ở máy này');
  expect(fs.existsSync(path.join(p.repo, '.aidev', 'project.yaml'))).toBe(false);
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev team jev home ') });
  try {
    const projectId = await prepare(win, p.repo, []);
    await openProjectTab(win, NAME, 'Agent');
    const jev = win.getByRole('group', { name: 'Jev' });
    const box = jev.getByRole('checkbox', { name: 'Bật Jev cho project này' });
    await expect(box).toBeDisabled();
    await expect(box).not.toBeChecked();
    const note = jev.getByRole('note');
    await expect(note).toContainText('Nhóm quy định.');
    await expect(note).toContainText('Khai trong file project của .aidev/ ở bản nhóm trên origin');

    // Engine kiểm lại lúc lưu (UI không phải chỗ chặn): bật qua API → `team_restricted`, cài đặt không đổi.
    expect(await callError(win, 'project.update', { projectId, settings: { decisions: { mode: 'on' } } })).toMatchObject({ code: 'invalid_input', reason: 'team_restricted' });
    expect((await projectOf(win, projectId))?.settings.decisions.mode).toBe('off');
  } finally {
    await app.close();
  }
});
