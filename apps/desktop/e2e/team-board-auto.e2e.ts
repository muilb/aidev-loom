/// <reference lib="dom" />
// T-17-43: bảng việc nhóm mức 1 trên bản đóng gói (F17): máy tự chạy lần lượt các thẻ đã nhận, tạm dừng còn sau khi mở lại app, "Dừng hết".
// Trạm thật ở tiến trình riêng (`station.ts`). Bước `code` của agent giả chờ một file cổng, nên test biết chắc session nào đang chạy.
import fs from 'node:fs';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { acceptAll, addReadyCard, boardSetup, column, joinStation, linkProject, openBoardOf, openSprint, openStationSettings } from './board-app.ts';
import { call, cleanupTmp, launch, prepare, sessionIds, tmp } from './packaged.ts';
import { type Station, startStation, stopStations } from './station.ts';

test.describe.configure({ timeout: 420_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);

const RUN_MS = 120_000;
/** NFR-05: "Dừng hết" phải xong trong 10 giây. */
const STOP_MS = 10_000;

const script = (gate: string) => `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan E2E: thêm ok.txt"
  code:
    - partial: ["Đang làm ", { wait: ${JSON.stringify(gate)} }, "xong."]
      files:
        ok.txt: "ok\\n"
`;

type Detail = { state: string; waitingFor?: string | null; createdAt: number };
const detail = (win: Page, sessionId: string) => call<Detail>(win, 'session.get', { sessionId });
const state = async (win: Page, sessionId: string) => (await detail(win, sessionId)).state;
const waitLine = (win: Page) => win.locator('.bd-wait');

/** App đã nối trạm và ghép project, sprint đang mở, có `titles.length` thẻ "Sẵn sàng" giao cho An. */
async function boardWithCards(win: Page, station: Station, repo: string, titles: readonly string[]): Promise<string> {
  const projectId = await prepare(win, repo, ['planner', 'implementer']);
  await openStationSettings(win);
  await joinStation(win, station, 'An', 'May-E2E');
  await linkProject(win, repo, 'WEB');
  await openBoardOf(win, projectId);
  await openSprint(win, 'Sprint 1');
  for (const [i, title] of titles.entries()) await addReadyCard(win, { code: `WEB-${i + 1}`, title, request: `Yêu cầu của ${title}`, assignee: 'An' });
  return projectId;
}

test('AC-17-02, AC-17-08: tạm dừng còn sau khi mở lại app; "Nhận tiếp" → ba thẻ chạy lần lượt, đều dừng ở bước duyệt trước PR', async () => {
  const gate = path.join(tmp('aidev-gate-'), 'mo');
  const { repo, env, gh } = boardSetup('aidev muc 1', script(gate));
  const titles = ['Việc một', 'Việc hai', 'Việc ba'];
  const station = await startStation('Trạm E2E');
  let { app, win } = await launch(env);
  try {
    const projectId = await boardWithCards(win, station, repo, titles);

    await test.step('AC-17-08: tạm dừng, nhận ba thẻ một lần, mở lại app → vẫn tạm dừng, chưa thẻ nào chạy', async () => {
      await win.getByRole('button', { name: 'Tạm dừng nhận việc' }).click();
      await expect(win.getByRole('button', { name: 'Nhận tiếp' })).toBeVisible();
      await acceptAll(win, titles.map((t) => `Yêu cầu của ${t}`));
      await expect(waitLine(win)).toHaveText('Chờ: đang tạm dừng nhận việc.');
      await app.close();
      ({ app, win } = await launch(env));
      await openBoardOf(win, projectId);
      await expect(win.getByRole('button', { name: 'Nhận tiếp' })).toBeVisible();
      await expect(win.getByRole('button', { name: 'Tạm dừng nhận việc' })).toHaveCount(0);
      // Dòng chờ chỉ có đúng một lý do khi đã nối lại trạm và đã xét ba thẻ.
      await expect(waitLine(win)).toHaveText('Chờ: đang tạm dừng nhận việc.');
      await expect(column(win, 'Sẵn sàng').getByRole('listitem')).toHaveCount(3);
      expect(await sessionIds(win, projectId)).toEqual([]);
    });

    await test.step('AC-17-02: "Nhận tiếp" → thẻ trên cùng tự chạy, hai thẻ kia chờ vì đủ số việc cùng lúc', async () => {
      await win.getByRole('button', { name: 'Nhận tiếp' }).click();
      await expect(column(win, 'Đang làm').getByRole('button', { name: 'Việc một' })).toBeVisible({ timeout: 30_000 });
      await expect(waitLine(win)).toHaveText('Chờ: đang chạy đủ 1 việc cùng lúc.');
      await expect(column(win, 'Sẵn sàng').getByRole('listitem')).toHaveCount(2);
      await expect.poll(() => sessionIds(win, projectId), { timeout: 30_000 }).toHaveLength(1);
    });

    await test.step('AC-17-02: không bấm gì thêm, cả ba tới bước duyệt, thẻ sau chỉ chạy khi thẻ trước đã tới đó', async () => {
      fs.writeFileSync(gate, '');
      const waiting = async () => (await call<{ waitingSessions?: number }>(win, 'board.status', {})).waitingSessions;
      await expect.poll(waiting, { timeout: RUN_MS }).toBe(3);
      await expect(column(win, 'Đang làm').getByRole('listitem')).toHaveCount(3);
      // Hết thẻ đã nhận thì không còn gì để chờ.
      await expect(waitLine(win)).toBeEmpty();
      const runs = [];
      for (const sessionId of await sessionIds(win, projectId)) {
        const { state, waitingFor, createdAt } = await detail(win, sessionId);
        const { items } = await call<{ items: { startedAt: number | null }[] }>(win, 'session.steps', { sessionId });
        runs.push({ state, waitingFor, createdAt, lastStep: Math.max(...items.map((s) => s.startedAt ?? 0)) });
      }
      runs.sort((a, b) => a.createdAt - b.createdAt);
      expect(runs.map((r) => [r.state, r.waitingFor])).toEqual(Array(3).fill(['waiting', 'approval']));
      for (const [i, next] of runs.slice(1).entries()) expect(next.createdAt).toBeGreaterThanOrEqual(runs[i]?.lastStep ?? Infinity);
      expect(gh.calls().filter((c) => c.args.join(' ').startsWith('pr create'))).toEqual([]);
    });
  } finally {
    await app.close();
  }
});

test('AC-17-09: "Dừng hết" và xác nhận → session từ thẻ dừng trong 10 giây, session khác chạy tiếp, máy tạm dừng nhận việc', async () => {
  const gate = path.join(tmp('aidev-gate-'), 'mo');
  const { repo, env } = boardSetup('aidev dung het', script(gate));
  const station = await startStation('Trạm E2E');
  const { app, win } = await launch(env);
  try {
    const projectId = await boardWithCards(win, station, repo, ['Việc một', 'Việc hai']);
    const { session: other } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'implement', projectId, title: 'Không từ thẻ', request: 'Thêm ok.txt' });
    await acceptAll(win, ['Yêu cầu của Việc một', 'Yêu cầu của Việc hai']);
    await expect(column(win, 'Đang làm').getByRole('button', { name: 'Việc một' })).toBeVisible({ timeout: 30_000 });
    // Trạm cho giữ thẻ thì thẻ đã sang "Đang làm"; app tạo session sau đó.
    await expect.poll(() => sessionIds(win, projectId), { timeout: 30_000 }).toHaveLength(2);
    const fromCard = (await sessionIds(win, projectId)).find((id) => id !== other.id) ?? '';
    const step = async (id: string) => (await call<{ currentStepId: string | null }>(win, 'session.get', { sessionId: id })).currentStepId;
    for (const id of [fromCard, other.id]) await expect.poll(() => step(id), { timeout: RUN_MS }).toBe('code');

    await test.step('huỷ ở hộp hỏi thì không dừng gì', async () => {
      await win.getByRole('button', { name: 'Dừng hết' }).click();
      await win.getByRole('dialog', { name: 'Dừng hết việc trên máy này?' }).getByRole('button', { name: 'Để chạy tiếp' }).click();
      expect(await state(win, fromCard)).toBe('running');
    });

    await test.step('xác nhận → session từ thẻ dừng trong 10 giây, session khác vẫn chạy', async () => {
      await win.getByRole('button', { name: 'Dừng hết' }).click();
      const dlg = win.getByRole('dialog', { name: 'Dừng hết việc trên máy này?' });
      await dlg.getByRole('button', { name: 'Dừng hết' }).click();
      await expect.poll(() => state(win, fromCard), { timeout: STOP_MS }).toBe('cancelled');
      await expect(win.getByText('Đã dừng 1 session.')).toBeVisible();
      expect(await state(win, other.id)).toBe('running');
    });

    await test.step('máy tạm dừng nên thẻ còn lại không tự chạy; session khác vẫn tới bước duyệt', async () => {
      await expect(win.getByRole('button', { name: 'Nhận tiếp' })).toBeVisible();
      fs.writeFileSync(gate, '');
      await expect.poll(async () => (await detail(win, other.id)).waitingFor, { timeout: RUN_MS }).toBe('approval');
      expect((await sessionIds(win, projectId)).sort()).toEqual([fromCard, other.id].sort());
      await expect(column(win, 'Sẵn sàng').getByRole('button', { name: 'Việc hai' })).toBeVisible();
    });
  } finally {
    await app.close();
  }
});
