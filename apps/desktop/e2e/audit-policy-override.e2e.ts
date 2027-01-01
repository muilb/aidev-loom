/// <reference lib="dom" />
// AC-13-04 phần `policy_override` trên bản đóng gói E2E (F13 R5, F08): hai session `implement` cùng vi phạm policy (agent giả
// thêm `npm.cmd`), người dùng Override một session kèm lý do và Từ chối session kia ngay trên thẻ. Màn Audit lọc
// `policy_override` trong tháng này → đúng một dòng, của session được Override, kèm lý do. Engine, git thật; remote bare, `gh` giả.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { call, cleanupTmp, fakeGh, launch, openSession, prepare, repoWithRemote, tmp } from './packaged.ts';

const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E"
  code:
    - text: "E2E đã thêm npm.cmd"
      files:
        npm.cmd: "@exit /b 0\\r\\n"
`;
const OVERRIDDEN = 'E2E cho qua policy';
const REJECTED = 'E2E không cho qua';
/** Câu của bảng rỗng (`f13.json` › `list.empty`). */
const EMPTY = 'Không có event nào khớp bộ lọc.';
const REASON = 'Nhóm cần file npm.cmd này';

type Detail = { state: string; stateReason: string | null; waitingFor: string | null; currentStepId: string | null };
type Pending = { items: { id: string; sessionId: string; kind: string }[] };

/** Tạo session `implement`, duyệt thẻ thay đổi, chờ tới thẻ override policy; trả id session. */
async function violatingSession(win: Page, projectId: string, title: string): Promise<string> {
  const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'implement', projectId, title, request: `${title}: thêm npm.cmd` });
  const pending = async (kind: string) => (await call<Pending>(win, 'approvals.pending', { limit: 100 })).items.find((a) => a.sessionId === session.id && a.kind === kind);
  await expect.poll(async () => (await pending('changes')) !== undefined, { timeout: 120_000 }).toBe(true);
  await call(win, 'approval.decide', { approvalId: (await pending('changes'))?.id, decision: 'approve' });
  await expect.poll(async () => (await pending('policy_override')) !== undefined, { timeout: 60_000 }).toBe(true);
  return session.id;
}

/** Quyết định trên thẻ override của session đang mở. */
async function decideOnCard(win: Page, button: 'Override' | 'Từ chối', reason: string): Promise<void> {
  const card = win.getByRole('region', { name: /^Cần bạn · / });
  await expect(card).toContainText('npm.cmd');
  const expand = win.getByRole('button', { name: 'Mở rộng', exact: true }); // Khung chính dưới 1 100 px: ô lý do ẩn tới khi mở (F03 R3b).
  if (await expand.isVisible()) await expand.click();
  await card.getByRole('textbox', { name: /^Lý do override/ }).fill(reason);
  await card.getByRole('button', { name: new RegExp(`^${button}`) }).click();
}

const endState = async (win: Page, sessionId: string): Promise<string> => {
  const s = await call<Detail>(win, 'session.get', { sessionId });
  return s.stateReason ? `${s.state}:${s.stateReason}` : s.state;
};

/** `YYYY-MM-DD` theo giờ của máy, như ô ngày của thanh lọc. */
const dayInput = (d: Date): string => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-13-04 (E2E, policy_override): lọc `policy_override` tháng này → đúng lần người dùng Override, kèm lý do; lần Từ chối không có', async () => {
  const p = repoWithRemote('aidev override ', {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
    'a.ts': 'export const a = 1;\n',
  });
  const started = new Date();
  const script = path.join(tmp('aidev override script '), 'kịch bản.yaml');
  fs.writeFileSync(script, SCRIPT);
  const { app, win } = await launch({
    AIDEV_HOME: tmp('aidev override home '), AIDEV_E2E_FAKE_SCRIPT: script, AIDEV_E2E_GH: fakeGh('https://github.example/o/r/pull/13').ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-'),
  });
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    const overridden = await violatingSession(win, projectId, OVERRIDDEN);
    const rejected = await violatingSession(win, projectId, REJECTED);

    await openSession(win, OVERRIDDEN);
    await decideOnCard(win, 'Override', REASON);
    await expect.poll(() => endState(win, overridden), { timeout: 60_000 }).toBe('succeeded');
    await openSession(win, REJECTED);
    await decideOnCard(win, 'Từ chối', 'Không thêm file chạy được vào repo');
    await expect.poll(() => endState(win, rejected), { timeout: 60_000 }).toBe('failed:policy_violation');

    await win.keyboard.press('Control+5');
    await expect(win.getByRole('heading', { level: 1, name: 'Audit' })).toBeVisible();
    const filter = win.getByRole('group', { name: 'Bộ lọc' });
    const days = async (from: Date, to: Date): Promise<void> => {
      await filter.getByLabel('Từ ngày').fill(dayInput(from));
      await filter.getByLabel('đến ngày').fill(dayInput(to));
    };
    const monthStart = new Date(started.getFullYear(), started.getMonth(), 1);
    await days(monthStart, new Date());
    await filter.getByRole('combobox', { name: 'Loại' }).selectOption('policy_override');
    const rows = win.getByRole('table', { name: 'Event audit' }).locator('tbody tr');
    await expect(rows).toHaveCount(1);
    const cells = rows.first().locator('td');
    await expect(cells.nth(1)).toHaveText('Người dùng');
    await expect(cells.nth(2)).toHaveText('policy_override');
    await expect(cells.nth(3)).toContainText(OVERRIDDEN);
    await expect(cells.nth(4).locator('.au-reason')).toHaveText(`Lý do: ${REASON}`);

    // Tháng trước không có lần nào.
    await days(new Date(started.getFullYear(), started.getMonth() - 1, 1), new Date(started.getFullYear(), started.getMonth(), 0));
    await expect(win.getByRole('status').filter({ hasText: EMPTY })).toBeVisible();
    // Đối chứng: cả hai session đều có event vi phạm policy, nên một dòng ở trên là do lọc đúng chứ không phải thiếu dữ liệu.
    await days(monthStart, new Date());
    await filter.getByRole('combobox', { name: 'Loại' }).selectOption('policy_result');
    await expect(rows).toHaveCount(2);
  } finally {
    await app.close();
  }
});
