// T-17-24, phần việc tự làm: hai app thật và một trạm thật, từ tạo thẻ tới "Xong" (F17 R9, R15, R19, R21, R23, R26, R28; AC-17-12, AC-17-17,
// AC-17-26 phần tự làm, AC-17-29; phần tự làm của AC-17-04, AC-17-11).
import type { ApiOutput, CardDraft } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { listDevices, revokeDevice } from '../../src/access/members.ts';
import { type App, openApp, stationProject, twoApps } from './office.ts';

type Board = ApiOutput<'board.get'>;
const PR = 'https://git.example.test/nhom/web/pull/';

/** Số lần giữ thẻ còn mở ở máy này. */
const openLinks = (app: App) => app.engine().services.db.prepare('SELECT count(*) AS n FROM board_link WHERE closed_at IS NULL').get<{ n: number }>()?.n;

/** Hai app cùng ghép một project của trạm, đã mở bảng và có sprint; thẻ do An tạo, giao Bình tự làm. */
async function office() {
  const { station, an, binh } = await twoApps();
  const shared = stationProject(station, 'WEB', null);
  const memberId = (name: string): string => listDevices(station.db()).find((d) => d.memberName === name)?.memberId ?? '';
  const seat = (app: App) => {
    const projectId = app.addProject('web', null, shared);
    const board = () => app.query<Board>('board.get', { projectId });
    const card = async (cardId: string) => (await board()).board?.cards.find((c) => c.card.id === cardId);
    const rev = async (cardId: string): Promise<number> => (await card(cardId))?.card.rev ?? 0;
    return {
      app, projectId, board, card, rev,
      local: async (cardId: string) => (await board()).local.find((l) => l.cardId === cardId),
      run: <T>(name: string, input: object) => app.command<T>(`board.${name}`, { projectId, ...input }),
      refused: (name: string, input: object) => app.refused('command', `board.${name}`, { projectId, ...input }),
      /** Chờ trạm đẩy tới, không tải lại bảng. */
      sees: (cardId: string, expected: object) => expect.poll(async () => (await card(cardId))?.card).toMatchObject(expected),
    };
  };
  const [a, b] = [seat(an), seat(binh)];
  expect([(await a.board()).board?.cards, (await b.board()).board?.cards]).toEqual([[], []]);
  await a.run('sprint.open', { sprint: { name: 'Sprint 1', goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' } });
  const draft: CardDraft = { title: 'Nút xuất', request: 'Thêm nút xuất', criteria: ['Có nút'], workflow: 'implement', size: 'S', mode: 'self', assigneeId: memberId('Bình') };
  const { id } = await a.run<{ id: string }>('card.save', { draft });
  await b.sees(id, { title: 'Nút xuất', state: 'backlog' });
  await a.sees(id, { state: 'backlog' });
  const ready = async (): Promise<void> => {
    await a.run('card.move', { cardId: id, expectedRev: await a.rev(id), to: 'ready' });
    await b.sees(id, { state: 'ready' });
  };
  const start = async () => b.run('card.start', { cardId: id, expectedRev: await b.rev(id) });
  return { station, seat, a, b, id, draft, ready, start };
}

it('AC-17-26, AC-17-12: Bình tự làm, dán link PR, làm lại một lần; chỉ An xác nhận "Xong" được; hai bảng luôn khớp nhau', async () => {
  const { station, a, b, id, ready, start } = await office();
  await ready();
  expect(await a.refused('card.start', { cardId: id, expectedRev: await a.rev(id) })).toBe('transition_not_allowed');

  expect(await start()).toEqual({ sessionId: null });
  await a.sees(id, { state: 'doing' });
  await b.sees(id, { state: 'doing' });
  expect((await a.card(id))?.claim).toMatchObject({ memberId: (await a.card(id))?.card.assigneeId });
  expect([await a.local(id), await b.local(id)]).toMatchObject([{ needsPrLink: false }, { needsPrLink: true, sessionId: null }]);
  expect(await a.refused('card.setPrLink', { cardId: id, prUrl: `${PR}0` })).toBe('claim_expired');

  // Tắt máy giữa chừng: thẻ vẫn do máy này giữ.
  b.app.restart();
  await b.app.untilConnection('online');
  expect(await b.local(id)).toMatchObject({ needsPrLink: true });
  await b.run('card.setPrLink', { cardId: id, prUrl: `${PR}1` });
  await a.sees(id, { state: 'review', prUrl: `${PR}1` });
  await b.sees(id, { state: 'review' });
  // Gửi xong thì máy này thôi giữ thẻ.
  expect(openLinks(b.app)).toBe(0);

  const done = async (who: typeof a) => ({ cardId: id, expectedRev: await who.rev(id), verdict: 'done', confirmed: true });
  expect(await b.refused('card.review', await done(b))).toBe('transition_not_allowed');
  expect((await a.card(id))?.card.state).toBe('review');

  await a.run('card.review', { cardId: id, expectedRev: await a.rev(id), verdict: 'rework', reason: 'Thiếu chữ' });
  await b.sees(id, { state: 'ready', rework: [{ reason: 'Thiếu chữ', prUrl: `${PR}1` }] });
  await start();
  await b.run('card.setPrLink', { cardId: id, prUrl: `${PR}2` });
  await a.sees(id, { state: 'review', prUrl: `${PR}2` });
  await a.run('card.review', await done(a));
  await b.sees(id, { state: 'done' });
  await a.sees(id, { state: 'done' });

  expect((await b.board()).board).toEqual((await a.board()).board);
  const { log } = await b.app.query<ApiOutput<'board.card'>>('board.card', { projectId: b.projectId, cardId: id });
  expect(log?.history.map((h) => h.action).toSorted()).toEqual(
    ['card.claim', 'card.claim', 'card.create', 'card.move', 'card.review', 'card.review', 'card.submit', 'card.submit'],
  );
  expect(b.app.engine().services.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  expect([...station.errors, ...a.app.errors, ...b.app.errors]).toEqual([]);
});

it('AC-17-29: hai người sửa từ cùng một bản → người lưu sau bị từ chối, không đè; lấy bản mới rồi lưu lại thì được', async () => {
  const { a, b, id, draft } = await office();
  const expectedRev = await a.rev(id);
  expect(await b.rev(id)).toBe(expectedRev);
  await a.run('card.save', { cardId: id, expectedRev, draft: { ...draft, title: 'Tên của An' } });
  expect(await b.refused('card.save', { cardId: id, expectedRev, draft: { ...draft, title: 'Tên của Bình' } })).toBe('card_changed');
  await b.sees(id, { title: 'Tên của An', rev: expectedRev + 1 });
  await b.run('card.save', { cardId: id, expectedRev: await b.rev(id), draft: { ...draft, title: 'Tên của Bình' } });
  await a.sees(id, { title: 'Tên của Bình', rev: expectedRev + 2 });
});

it('hai lệnh lưu gửi cùng lúc từ cùng một bản → đúng một lệnh được nhận', async () => {
  const { a, b, id, draft } = await office();
  const expectedRev = await a.rev(id);
  const save = (who: typeof a, title: string) => who.run('card.save', { cardId: id, expectedRev, draft: { ...draft, title } }).then(() => title, () => null);
  const kept = (await Promise.all([save(a, 'An'), save(b, 'Bình')])).filter((t) => t !== null);
  expect(kept).toHaveLength(1);
  for (const who of [a, b]) await who.sees(id, { title: kept[0], rev: expectedRev + 1 });
});

it('AC-17-17: thu hồi máy của Bình khi đang giữ thẻ → Bình không nhận thêm thay đổi và không gửi được kết quả; An vẫn làm việc', async () => {
  const { station, a, b, id, draft, ready, start } = await office();
  await ready();
  await start();
  await a.sees(id, { state: 'doing' });
  await b.sees(id, { state: 'doing' });
  revokeDevice(station.db(), listDevices(station.db()).find((d) => d.memberName === 'Bình')?.id ?? '', station.now());

  const later = await a.run<{ id: string }>('card.save', { draft: { ...draft, title: 'Sau khi thu hồi' } });
  await a.sees(later.id, { title: 'Sau khi thu hồi' });
  await b.app.untilConnection('revoked');
  expect(b.app.key()).toBeNull();
  expect(await b.card(later.id)).toBeUndefined();
  expect(await b.refused('card.setPrLink', { cardId: id, prUrl: `${PR}1` })).not.toBeUndefined();
  expect((await a.card(id))?.card).toMatchObject({ state: 'doing', prUrl: null });
});

it('INV-24, AC-17-04 phần tự làm: Bình bấm "Bắt đầu" cùng lúc trên hai máy → đúng một máy giữ thẻ, máy kia báo đã có người giữ', async () => {
  const { station, seat, a, b, id, ready } = await office();
  const second = openApp('Bình');
  await second.join(station);
  const b2 = seat(second);
  await b2.board();
  await ready();
  await b2.sees(id, { state: 'ready' });
  const input = { cardId: id, expectedRev: await b.rev(id) };
  const both = [b, b2];
  const results = await Promise.all(both.map((who) => who.run('card.start', input).then(() => 'giữ', (e: unknown) => String(e))));
  const won = results.indexOf('giữ');
  expect(results.filter((r) => r === 'giữ')).toHaveLength(1);
  // Trước T-17-29 lý do nằm ở `details.refusal`, từ T-17-29 là mã riêng.
  expect(results[1 - won]).toMatch(/"refusal":"claimed"|"reason":"card_claimed"/);
  const [winner, loser] = won === 0 ? [b, b2] : [b2, b];
  expect([openLinks(winner.app), openLinks(loser.app)]).toEqual([1, 0]);

  await loser.sees(id, { state: 'doing' });
  expect([await winner.local(id), await loser.local(id)]).toMatchObject([{ needsPrLink: true }, { needsPrLink: false }]);
  expect(await loser.refused('card.setPrLink', { cardId: id, prUrl: `${PR}1` })).toBe('claim_expired');
  await winner.run('card.setPrLink', { cardId: id, prUrl: `${PR}1` });
  await a.sees(id, { state: 'review', prUrl: `${PR}1` });
  expect(openLinks(winner.app)).toBe(0);
});

it('AC-17-11 phần tự làm: máy giữ thẻ mất liên lạc quá 30 phút → An trả thẻ lại được; máy đó mở lại thì thôi giữ, không ghi đè', async () => {
  const { station, a, b, id, ready, start } = await office();
  await ready();
  await start();
  await a.sees(id, { state: 'doing' });
  b.app.close();
  const release = async () => ({ cardId: id, expectedRev: await a.rev(id), reason: 'Máy tắt từ hôm qua' });
  station.clock.skewMs = 29 * 60_000;
  expect(await a.refused('card.release', await release())).toBe('transition_not_allowed');
  station.clock.skewMs = 31 * 60_000;
  await a.run('card.release', await release());
  await a.sees(id, { state: 'ready' });

  b.app.restart();
  await b.app.untilConnection('online');
  await b.sees(id, { state: 'ready' });
  expect(await b.refused('card.setPrLink', { cardId: id, prUrl: `${PR}1` })).toBe('claim_expired');
  expect(openLinks(b.app)).toBe(0);
  await a.sees(id, { state: 'ready', prUrl: null });
});

it('trạm dừng rồi chạy lại → trong lúc dừng xem được bảng cũ nhưng không lưu được; chạy lại thì hai app tự nối và khớp nhau', async () => {
  const { station, a, b, id, draft } = await office();
  await station.stop();
  await b.app.untilConnection('offline');
  expect(await b.card(id)).toMatchObject({ card: { title: 'Nút xuất' } });
  expect(await b.refused('card.save', { cardId: id, expectedRev: await b.rev(id), draft: { ...draft, title: 'x' } })).toBe('station_offline');
  await station.start();
  await expect.poll(async () => {
    try {
      await a.run('card.save', { cardId: id, expectedRev: await a.rev(id), draft: { ...draft, title: 'Tên mới' } });
      return true;
    } catch {
      return false;
    }
  }, { timeout: 60_000, interval: 250 }).toBe(true);
  // Đọc bản sao trên đĩa, không gọi `board.get`: chính app phải tự nghe lại.
  const saved = () => b.app.engine().services.db.prepare('SELECT board_json AS json FROM board_cache').get<{ json: string }>()?.json;
  // App thử lại sau 1, 3, 10 rồi 30 giây: máy chậm có thể lỡ lần thứ ba.
  await expect.poll(saved, { timeout: 60_000, interval: 250 }).toContain('Tên mới');
}, 150_000);
