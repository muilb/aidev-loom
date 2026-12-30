/// <reference lib="dom" />
// T-17-81: lập sprint trên bản đóng gói (F17 R36–R40), từ soạn kế hoạch tới "Sẵn sàng". Trạm thật ở tiến trình riêng, app nối bằng HTTPS như
// `team-board.e2e.ts`. Mọi bước lập kế hoạch đi qua UI; chỉ chín thẻ Backlog có sẵn là tạo bằng API.
import { expect, type Page, test } from '@playwright/test';
import { boardSetup, column, joinStation, linkProject, openBoardOf, openStationSettings } from './board-app.ts';
import { call, cleanupTmp, launch, prepare, sessionIds } from './packaged.ts';
import { startStation, stopStations } from './station.ts';

const COUNT = 9;
interface Snapshot {
  board: { members: { id: string }[]; sprints: { id: string; name: string; state: string }[]; cards: { card: { number: number; state: string; position: number; assigneeId: string | null; size: string | null; sprintId: string | null } }[] };
}
/** Số việc ở cột "Sẵn sàng", theo thứ tự trên bảng. */
const ready = ({ board }: Snapshot) => board.cards.map((c) => c.card).filter((c) => c.state === 'ready').sort((a, b) => a.position - b.position).map((c) => c.number);
const planned = (win: Page) => win.getByRole('region', { name: /^Trong kế hoạch \(\d+\)$/ });
const area = (win: Page) => win.getByRole('region', { name: 'Đưa kế hoạch đi' });

test.describe.configure({ timeout: 300_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);

test('AC-17-46, AC-17-49, AC-17-50: soạn kế hoạch, mở lại app vẫn còn, đưa đi → một sprint, thẻ "Sẵn sàng" đúng thứ tự, chưa máy nào chạy; thẻ cuối thêm vào sprint đang mở', async () => {
  const { repo, env } = boardSetup('aidev lap sprint', 'schema: aidev/fake-script@1\nsteps:\n  plan:\n    - text: "Plan E2E"\n');
  const station = await startStation('Trạm E2E');
  let { app, win } = await launch(env);
  try {
    const projectId = await prepare(win, repo, ['planner', 'implementer']);
    const board = () => call<Snapshot>(win, 'board.get', { projectId });

    await test.step('nối trạm, ghép project, có chín thẻ ở Backlog', async () => {
      await openStationSettings(win);
      await joinStation(win, station, 'An', 'May-E2E');
      await linkProject(win, repo, 'WEB');
      for (let n = 1; n <= COUNT; n++) {
        const draft = { title: `Việc ${n}`, request: `Yêu cầu ${n}`, criteria: ['Có file ok.txt'], workflow: 'implement', size: null, mode: 'agent', assigneeId: null };
        await call(win, 'board.card.save', { projectId, draft });
      }
      await openBoardOf(win, projectId);
      await expect(win.getByRole('region', { name: `Backlog ${COUNT}` })).toBeVisible();
    });

    await test.step('AC-17-46: tám thẻ, gán người và cỡ một lần, đưa thẻ 8 lên đầu', async () => {
      await win.getByRole('button', { name: 'Lập sprint', exact: true }).click();
      await win.getByRole('textbox', { name: 'Tên sprint' }).fill('Sprint 1');
      const backlog = win.getByRole('region', { name: /^Backlog \(\d+\)$/ });
      for (let n = 1; n < COUNT; n++) await backlog.getByRole('checkbox', { name: `Chọn WEB-${n}` }).check();
      await backlog.getByRole('button', { name: `Thêm ${COUNT - 1} thẻ` }).click();
      await expect(win.getByRole('button', { name: 'Đưa 8 thẻ sang "Sẵn sàng"…' })).toBeDisabled();
      await planned(win).getByRole('checkbox', { name: 'Chọn tất cả' }).check();
      const bulk = planned(win).getByRole('group', { name: 'Đặt cho các thẻ đang chọn' });
      await bulk.getByRole('combobox', { name: 'Người phụ trách' }).selectOption({ label: 'An' });
      await bulk.getByRole('combobox', { name: 'Cỡ' }).selectOption('S');
      await bulk.getByRole('button', { name: 'Đặt cho 8 thẻ' }).click();
      await planned(win).getByRole('button', { name: 'Xếp chỗ WEB-8' }).click();
      await win.getByRole('menuitem', { name: 'Lên đầu' }).click();
      await expect(win.getByRole('button', { name: 'Đưa 8 thẻ sang "Sẵn sàng"…' })).toBeEnabled();
      await expect(win.getByText('Đã lưu trên máy này. Nhóm chưa thấy kế hoạch.')).toBeVisible();
    });

    await app.close();
    ({ app, win } = await launch(env));

    await test.step('AC-17-46: mở lại app thì kế hoạch còn nguyên, trạm chưa nhận gì', async () => {
      await openBoardOf(win, projectId);
      expect(await board()).toMatchObject({ board: { sprints: [], cards: Array.from({ length: COUNT }, () => ({ card: { state: 'backlog', assigneeId: null, rev: 1 } })) } });
      await win.getByRole('button', { name: 'Lập sprint', exact: true }).click();
      await expect(win.getByRole('textbox', { name: 'Tên sprint' })).toHaveValue('Sprint 1');
      await expect(planned(win).getByRole('listitem')).toHaveCount(COUNT - 1);
      await expect(planned(win).getByRole('listitem').first()).toContainText('WEB-8');
    });

    await test.step('AC-17-49: đưa đi → một sprint, đúng thứ tự, người, cỡ; An phải nhận rồi máy mới chạy', async () => {
      await win.getByRole('button', { name: 'Đưa 8 thẻ sang "Sẵn sàng"…' }).click();
      const dlg = win.getByRole('dialog');
      await expect(dlg).toContainText('Sprint "Sprint 1" sẽ được mở');
      await dlg.getByRole('button', { name: 'Đưa 8 thẻ đi' }).click();
      await expect(area(win)).toContainText('Đã đưa xong 8/8 thẻ.');
      await expect(area(win)).toContainText('Đang chờ nhận: An 8 thẻ.');
      await expect.poll(async () => ready(await board())).toEqual([8, 1, 2, 3, 4, 5, 6, 7]);
      const { members, sprints, cards } = (await board()).board;
      expect(sprints).toMatchObject([{ name: 'Sprint 1', state: 'open' }]);
      for (const { card } of cards.filter((c) => c.card.number < COUNT)) expect(card).toMatchObject({ assigneeId: members[0]?.id, size: 'S', sprintId: sprints[0]?.id });
      expect(await sessionIds(win, projectId)).toEqual([]);
    });

    await test.step('AC-17-50: soạn tiếp thẻ còn lại, thêm vào sprint đang mở → không đóng, không mở sprint nào', async () => {
      await win.getByRole('region', { name: /^Backlog \(1\)$/ }).getByRole('checkbox', { name: 'Chọn WEB-9' }).check();
      await win.getByRole('button', { name: 'Thêm 1 thẻ' }).click();
      await planned(win).getByRole('combobox', { name: 'Người phụ trách của WEB-9' }).selectOption({ label: 'An' });
      await planned(win).getByRole('combobox', { name: 'Cỡ của WEB-9' }).selectOption('M');
      await win.getByRole('button', { name: 'Đưa 1 thẻ sang "Sẵn sàng"…' }).click();
      const dlg = win.getByRole('dialog');
      await expect(dlg.getByRole('button', { name: 'Đưa 1 thẻ đi' })).toBeDisabled();
      await dlg.getByRole('radio', { name: 'Thêm vào Sprint 1' }).check();
      await dlg.getByRole('button', { name: 'Đưa 1 thẻ đi' }).click();
      await expect(area(win)).toContainText('Đã đưa xong 1/1 thẻ.');
      await expect.poll(async () => ready(await board())).toEqual([8, 1, 2, 3, 4, 5, 6, 7, 9]);
      expect((await board()).board.sprints).toHaveLength(1);
    });

    await test.step('về bảng: chín thẻ ở "Sẵn sàng", chờ An nhận', async () => {
      await win.getByRole('button', { name: 'Quay lại bảng', exact: true }).click();
      await expect(column(win, 'Sẵn sàng')).toHaveAccessibleName(`Sẵn sàng ${COUNT}`);
      await expect(win.getByRole('button', { name: `Nhận các việc của tôi (${COUNT})` })).toBeVisible();
    });
  } finally {
    await app.close();
  }
});
