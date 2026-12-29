// @ts-nocheck
/// <reference lib="dom" />
// Chỉ để đo (xem tools-do/README.md), không gộp vào `int`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import { seed } from '../../../tools-do/seed.mjs';
import { call, cleanupTmp, launch, prepare, repoWithRemote, setWindowSize, tmp } from './packaged.ts';
import { startStation, stopStations } from './station.ts';
test.describe.configure({ timeout: 900_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return `${Math.round(s[s.length >> 1])} (${Math.round(s[0])}–${Math.round(s.at(-1))})`; };
const count = "document.querySelectorAll('.bd-column li').length";
const box = "document.querySelector('.bd-sidebar input[type=checkbox]').click()";
const screen = (s) => `document.querySelector('.shell-iconbar-button[data-screen="${s}"]').click()`;
const sprint = (name) => `[...document.querySelectorAll('.bd-sidebar button')].find((b) => b.textContent.startsWith('${name}')).click()`;
/** Bấm trong trang, chờ `ready` đúng rồi thêm hai khung hình: tới lúc người dùng thấy. */
const timed = (win, act, ready) => win.evaluate(`(async () => {
  const t = performance.now();
  ${act};
  while (!(${ready})) {
    if (performance.now() - t > 90000) throw new Error('không đạt: ' + ${JSON.stringify(ready)} + ', đang có ' + ${count});
    await new Promise((r) => setTimeout(r, 4));
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return performance.now() - t;
})()`);
for (const n of [500, 5000]) test(`đo ${n} thẻ`, async () => {
  const p = repoWithRemote('aidev do ', { 'a.ts': 'export const a = 1;\n' });
  const station = await startStation('Trạm đo');
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev do home ') });
  try {
    const projectId = await prepare(win, p.repo, ['planner']);
    await setWindowSize(app, win, 1440, 900);
    const { fingerprint } = await call(win, 'board.probe', { address: station.address });
    await call(win, 'board.confirmCert', { address: station.address, fingerprint });
    await call(win, 'board.join', { code: station.invite('An'), deviceName: 'May-do' });
    const file = path.join(station.dir, 'station.db');
    const db = new DatabaseSync(file, { timeout: 5000 });
    const an = db.prepare("SELECT id FROM members WHERE name = 'An'").get().id;
    const binh = '01' + '9'.repeat(24);
    db.prepare('INSERT INTO members VALUES (?, ?, ?)').run(binh, 'Bình', Date.now());
    db.close();
    const pid = seed(file, n, { an, binh });
    await call(win, 'settings.update', { board: { level: 0 } });
    await call(win, 'board.linkProject', { projectId, target: { stationProjectId: pid } });
    await win.keyboard.press('Control+6');
    const sel = win.getByRole('combobox', { name: 'Project của màn này' });
    await expect(sel).toBeVisible();
    if ((await sel.inputValue()) !== projectId) await sel.selectOption(projectId);
    await expect(win.locator('.bd-column li').first()).toBeVisible({ timeout: 120_000 });
    const out = { 'số thẻ': n };
    const shown = await win.evaluate(count);
    out['thẻ hiện mặc định'] = shown;
    await win.waitForTimeout(2000);
    const open = [], mine = [], mineOff = [], all = [], allMine = [], back = [];
    for (let i = 0; i < 5; i++) { await win.evaluate(screen('projects')); await win.waitForTimeout(800); open.push(await timed(win, screen('board'), `${count} >= ${shown}`)); }
    out['mở lại màn Bảng việc, ms'] = med(open);
    await win.waitForTimeout(1500);
    for (let i = 0; i < 5; i++) { mine.push(await timed(win, box, `${count} < ${shown}`)); mineOff.push(await timed(win, box, `${count} >= ${shown}`)); }
    Object.assign(out, { 'bật "Việc của tôi", ms': med(mine), 'tắt "Việc của tôi", ms': med(mineOff) });
    for (let i = 0; i < 5; i++) {
      all.push(await timed(win, sprint('Tất cả'), `${count} >= ${n}`));
      out['phần tử DOM khi hiện tất cả'] = await win.evaluate("document.querySelectorAll('*').length");
      allMine.push(await timed(win, box, `${count} < ${n / 2}`));
      await timed(win, box, `${count} >= ${n}`);
      back.push(await timed(win, sprint('Sprint 21'), `${count} <= ${shown}`));
    }
    Object.assign(out, { 'chọn "Tất cả" sprint, ms': med(all), 'bật "Việc của tôi" khi hiện tất cả, ms': med(allMine), 'về lại sprint đang mở, ms': med(back) });
    const { id } = (await call(win, 'board.get', { projectId })).board.cards.find((x) => x.card.state === 'backlog').card;
    const change = async (tag) => {
      const xs = [];
      for (let i = 0; i < 5; i++) {
        const { rev, request, criteria, workflow, size, mode, assigneeId } = (await call(win, 'board.get', { projectId })).board.cards.find((x) => x.card.id === id).card;
        const title = `Đổi ${tag} ${i}`, t = performance.now();
        await call(win, 'board.card.save', { projectId, cardId: id, expectedRev: rev, draft: { title, request, criteria, workflow, size, mode, assigneeId } });
        await win.waitForFunction((x) => document.querySelector('.bd-columns')?.textContent.includes(x), title, { polling: 10, timeout: 60_000 });
        xs.push(performance.now() - t);
        await win.waitForTimeout(1500);
      }
      return med(xs);
    };
    out['lưu một thẻ → chữ mới hiện, ms'] = await change('A');
    await timed(win, sprint('Tất cả'), `${count} >= ${n}`);
    out['như trên, khi hiện tất cả, ms'] = await change('B');
    const text = JSON.stringify(out, null, 1);
    fs.writeFileSync(path.join(process.env.DO_RA ?? os.tmpdir(), `do-man-hinh-${n}.json`), text);
    console.log(text);
  } finally { await app.close(); }
});
