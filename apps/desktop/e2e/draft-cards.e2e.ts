/// <reference lib="dom" />
// T-17-88: soạn thẻ trong chat rồi đưa vào Backlog, trên bản đóng gói (F17 R43–R45). Trạm thật ở tiến trình riêng, agent theo kịch bản. Đứt mạng
// giữa chừng đã có test hai máy ở engine-host, ở đây không lặp lại.
import { expect, type Page, test } from '@playwright/test';
import { boardSetup, joinStation, linkProject, openStationSettings } from './board-app.ts';
import { call, cleanupTmp, launch, prepare } from './packaged.ts';
import { startStation, stopStations } from './station.ts';

const REQUEST = 'Tôi cần xuất dữ liệu';
const DRAFTS = ['Nút xuất CSV', 'Trang trống', 'Xuất theo ngày'];
const block = JSON.stringify({
  cards: DRAFTS.map((title, i) => ({ title, request: `Làm ${title}`, criteria: ['Có file ok.txt'], size: 'S', sizeReason: 'Một màn', workflow: 'implement', after: i === 2 ? [1] : [], from: 'Câu của người dùng' })),
});
const SCRIPT = ['schema: aidev/fake-script@1', 'steps:', '  chat:', '    text: |', '      Đây là các thẻ.', '', '      ```aidev-cards', `      ${block}`, '      ```', ''].join('\n');

type Snapshot = { board: { cards: { card: { number: number; title: string; state: string } }[] } };
/** Nút cạnh ô nhập. Nhãn gập của tin đã gửi có tên dài hơn ("Soạn thẻ: Phần app gửi kèm"). */
const draftButton = (win: Page) => win.getByRole('button', { name: 'Soạn thẻ', exact: true });
/** Mở chat `REQUEST` từ danh sách Chats. */
async function openChat(win: Page): Promise<void> {
  await win.keyboard.press('Control+1');
  await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*1$/ }).click();
  await win.getByRole('list', { name: 'Chats' }).getByRole('button', { name: new RegExp(REQUEST) }).click();
  await expect(draftButton(win)).toBeVisible();
}

test.describe.configure({ timeout: 300_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);

test('AC-17-53, AC-17-56: "Soạn thẻ" → ba thẻ nháp, trạm chưa nhận gì; đưa vào Backlog đúng thứ tự, thẻ trùng tiêu đề phải tự chọn; mở lại app vẫn thấy "Đã tạo"', async () => {
  const { repo, env } = boardSetup('aidev soan the', SCRIPT);
  const station = await startStation('Trạm E2E');
  let { app, win } = await launch(env);
  try {
    const projectId = await prepare(win, repo, ['assistant']);
    const titles = async () => (await call<Snapshot>(win, 'board.get', { projectId })).board.cards.map((c) => c.card).sort((a, b) => a.number - b.number).map((c) => c.title);
    const bar = () => win.getByRole('region', { name: 'Đưa thẻ nháp vào Backlog' });

    await test.step('nối trạm, ghép project, trên bảng có sẵn một thẻ trùng tiêu đề', async () => {
      await openStationSettings(win);
      await joinStation(win, station, 'An', 'May-E2E');
      await linkProject(win, repo, 'WEB');
      await call(win, 'board.card.save', { projectId, draft: { title: 'Trang trống', request: '', criteria: [], workflow: 'implement', size: null, mode: 'agent', assigneeId: null } });
    });

    await test.step('AC-17-53: chỉ lượt "Soạn thẻ" mới ra thẻ nháp, và chưa có thẻ nào trên trạm', async () => {
      const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'chat', projectId, request: REQUEST });
      await expect.poll(async () => (await call<{ waitingFor: string | null }>(win, 'session.get', { sessionId: session.id })).waitingFor, { timeout: 60_000 }).toBe('input');
      await openChat(win);
      await expect(win.getByText('3 thẻ nháp')).toHaveCount(0);
      await draftButton(win).click();
      await expect(win.getByText('3 thẻ nháp')).toBeVisible({ timeout: 60_000 });
      expect(await titles()).toEqual(['Trang trống']);
    });

    await test.step('AC-17-56: thẻ trùng không chọn sẵn; hai thẻ kia vào Backlog đúng thứ tự', async () => {
      await win.getByRole('button', { name: 'Xem và tạo' }).click();
      await expect(win.getByRole('checkbox', { name: /Trang trống/ })).not.toBeChecked();
      await bar().getByRole('button', { name: 'Đưa 2 thẻ vào Backlog' }).click();
      await expect(bar()).toContainText('Đã tạo 2 thẻ.');
      await expect(win.getByText('Đã tạo WEB-2', { exact: true })).toBeVisible();
      await expect(win.getByText('Đã tạo WEB-3', { exact: true })).toBeVisible();
      expect(await titles()).toEqual(['Trang trống', 'Nút xuất CSV', 'Xuất theo ngày']);
    });

    await test.step('tự chọn thẻ trùng rồi tạo tiếp → thêm đúng một thẻ', async () => {
      await win.getByRole('checkbox', { name: /Trang trống/ }).check();
      await bar().getByRole('button', { name: 'Tạo tiếp 1 thẻ' }).click();
      await expect(win.getByText('Đã tạo WEB-4', { exact: true })).toBeVisible();
      expect(await titles()).toEqual(['Trang trống', 'Nút xuất CSV', 'Xuất theo ngày', 'Trang trống']);
    });

    await app.close();
    ({ app, win } = await launch(env));

    await test.step('AC-17-56: mở lại app, vẫn biết thẻ nào đã tạo và không tạo lại được', async () => {
      await openChat(win);
      await win.getByRole('button', { name: 'Xem và tạo' }).click();
      for (const code of ['WEB-2', 'WEB-3', 'WEB-4']) await expect(win.getByText(`Đã tạo ${code}`, { exact: true })).toBeVisible();
      await expect(bar()).toContainText('Đã tạo 3 thẻ.');
      await expect(bar().getByRole('button', { name: /^(Đưa|Tạo tiếp)/ })).toHaveCount(0);
    });
  } finally {
    await app.close();
  }
});
