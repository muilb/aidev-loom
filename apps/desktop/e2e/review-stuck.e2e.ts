/// <reference lib="dom" />
// T-07-16 (F07 §5, R6): workflow built-in `implement-review` trên bản đóng gói E2E. Reviewer giả báo đúng hai lỗi cũ ở hai vòng liền nhau nên
// session dừng vì kẹt; người dùng xem thẻ reviewer, bỏ qua từng lỗi ngay trên thẻ báo kẹt rồi chạy tiếp tới bước duyệt. Mọi thao tác đi qua UI.
import fs from 'node:fs';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, fakeGh, launch, prepare, repoWithRemote, sessionIds, stepItems, stepStates, tmp } from './packaged.ts';

const REQUIREMENT = 'Chưa có kiểm tra email theo yêu cầu';
const IN_FILE = 'Thiếu kiểm rỗng';
const REASON = 'Đã kiểm ở chỗ gọi rồi';
/** Vòng nào reviewer cũng báo đúng hai lỗi này. Vòng 2 agent chỉ sửa file khác, nên lần review sau có commit mới mà lỗi vẫn còn. */
const SCRIPT = `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan E2E"
  code:
    - text: "E2E vòng 1"
      files: { a.ts: "export const a = 2;\\n", ok.txt: "ok\\n" }
    - text: "E2E vòng 2"
      files: { ok.txt: "ok 2\\n" }
  review:
    - structured:
        verdict: fail
        findings:
          - { ref: null, file: null, line: null, severity: major, message: "${REQUIREMENT}" }
          - { ref: null, file: a.ts, line: 1, severity: major, message: "${IN_FILE}" }
`;

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

async function start(win: Page, projectId: string): Promise<string> {
  await win.keyboard.press('Control+N');
  const dlg = win.getByRole('dialog', { name: 'Session mới' });
  await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
  await dlg.getByRole('radio', { name: /^Thực hiện một thay đổi, có review chéo/ }).check();
  await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill('E2E review: kiểm tra email');
  const go = dlg.getByRole('button', { name: 'Bắt đầu' });
  await expect(go).toHaveAttribute('aria-disabled', 'false');
  await go.click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => sessionIds(win, projectId), { timeout: 30_000 }).toHaveLength(1);
  return (await sessionIds(win, projectId))[0] ?? '';
}

/** Lần chạy review mới nhất ở tab Kiểm tra: thẻ reviewer có hai lỗi, đều ở trạng thái `state`. */
async function expectReviewer(win: Page, verdict: string, state: string): Promise<void> {
  await win.getByRole('tab', { name: 'Kiểm tra' }).click();
  const card = win.getByRole('region', { name: `Reviewer 1: fake / fake-large ${verdict}` }).first();
  await expect(card.getByRole('row').filter({ hasText: REQUIREMENT })).toContainText(/Yêu cầu/);
  await expect(card.getByRole('row').filter({ hasText: IN_FILE })).toContainText('a.ts:1');
  await expect(card.getByRole('row').filter({ hasText: state })).toHaveCount(2);
}

test('T-07-16, AC-07-05, AC-07-15: review báo lại đúng các lỗi cũ → dừng vì kẹt, thẻ reviewer ghi "Yêu cầu" → bỏ qua từng lỗi trên thẻ → chạy tiếp từ review → chờ duyệt', async () => {
  const p = repoWithRemote('aidev review ', {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n',
    'a.ts': 'export const a = 1;\n',
  });
  const scriptFile = path.join(tmp('aidev review script '), 'kịch bản.yaml');
  fs.writeFileSync(scriptFile, SCRIPT);
  const { app, win } = await launch({
    AIDEV_HOME: tmp('aidev review home '), AIDEV_E2E_FAKE_SCRIPT: scriptFile, AIDEV_E2E_GH: fakeGh('https://github.example/o/r/pull/42').ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-'),
  });
  try {
    // Reviewer phải khác họ model với bên viết code (F07 R3).
    const projectId = await prepare(win, p.repo, ['planner', 'implementer'], {}, { reviewer: 'large' });
    const sessionId = await start(win, projectId);

    const stuck = win.getByRole('region', { name: 'Bước "review" bị kẹt: hai lần review liên tiếp báo cùng các vấn đề' });
    await expect(stuck).toBeVisible({ timeout: 150_000 });
    expect(await call(win, 'session.get', { sessionId })).toMatchObject({ state: 'failed', stateReason: 'step_failed', currentStepId: 'review', resumable: true });
    const attempts = async (id: string) => (await stepItems(win, sessionId)).find((s) => s.stepId === id)?.attempts;
    expect([await attempts('code'), await attempts('review')]).toEqual([2, 2]);
    await expect(stuck.getByRole('row')).toHaveCount(3);
    await expectReviewer(win, 'không đạt', 'đang mở');

    for (const message of [REQUIREMENT, IN_FILE]) {
      await stuck.getByRole('button', { name: `Bỏ qua: ${message}` }).click();
      await stuck.getByRole('textbox').fill(REASON);
      await stuck.getByRole('button', { name: 'Xác nhận bỏ qua' }).click();
      await expect(stuck.getByRole('button', { name: `Mở lại: ${message}` })).toBeVisible();
    }
    await expect(stuck).toContainText('Mọi vấn đề lặp lại đều đã được bỏ qua.');

    await win.locator('header.sh').getByRole('button', { name: 'Chạy tiếp…' }).click();
    const dlg = win.getByRole('dialog', { name: 'Chạy tiếp session' });
    await expect(dlg.getByRole('radio', { name: /review/ })).toBeChecked();
    await dlg.getByRole('button', { name: 'Chạy tiếp', exact: true }).click();
    await expect(dlg).toBeHidden();

    // Reviewer vẫn báo lại hai lỗi đó, nhưng người dùng đã bỏ qua nên bước đạt (AC-07-13).
    await expect(win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' })).toBeVisible({ timeout: 120_000 });
    await expect(stuck).toBeHidden();
    expect(await stepStates(win, sessionId)).toMatchObject({ code: 'passed', test: 'passed', review: 'passed' });
    expect([await attempts('code'), await attempts('review')]).toEqual([2, 3]);
    await expectReviewer(win, 'không đạt', 'đã bỏ qua');
  } finally {
    await app.close();
  }
});
