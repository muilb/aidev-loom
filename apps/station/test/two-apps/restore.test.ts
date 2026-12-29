// T-17-65: trạm khôi phục bản sao lưu trong lúc hai app đang dùng (F17 R32; AC-17-18), trạm thật và hai app thật.
import type { ApiOutput, CardDraft } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { restoreBackup } from '../../src/backup/restore.ts';
import { writeBackup } from '../../src/backup/snapshot.ts';
import { listDevices } from '../../src/access/members.ts';
import { applyCommand } from '../../src/board/apply.ts';
import { newId } from '../../src/store/ids.ts';
import { type App, stationProject, twoApps } from './office.ts';

it('AC-17-18: trạm khôi phục bản sao lưu hôm trước → hai app tự nối lại, không hỏi mã mời, hiện đúng bản đó; ghi tiếp được', async () => {
  const { station, an, binh } = await twoApps();
  const shared = stationProject(station, 'WEB', null);
  const [ofAn, ofBinh] = [an, binh].map((app) => ({ app, projectId: app.addProject('web', null, shared) })) as [{ app: App; projectId: string }, { app: App; projectId: string }];
  const board = async ({ app, projectId }: typeof ofAn) => (await app.query<ApiOutput<'board.get'>>('board.get', { projectId })).board;
  const save = (who: typeof ofAn, input: object) => who.app.command<{ id: string }>('board.card.save', { projectId: who.projectId, ...input });
  /** Bản sao trên đĩa của app, không gọi `board.get`: chính app phải tự biết. */
  const titles = ({ app }: typeof ofAn) => {
    const json = app.engine().services.db.prepare('SELECT board_json AS json FROM board_cache').get<{ json: string }>()?.json ?? '{"cards":[]}';
    return (JSON.parse(json) as { cards: { card: { number: number; title: string } }[] }).cards
      .map((c) => c.card).toSorted((x, y) => x.number - y.number).map((c) => c.title);
  };
  const bothShow = (expected: string[]) => expect.poll(() => [titles(ofAn), titles(ofBinh)], { timeout: 60_000, interval: 250 }).toEqual([expected, expected]);
  const draft: CardDraft = { title: 'Hôm trước', request: 'x', criteria: ['x'], workflow: 'implement', size: 'S', mode: 'self', assigneeId: null };

  expect([(await board(ofAn))?.cards, (await board(ofBinh))?.cards]).toEqual([[], []]);
  const { id } = await save(ofAn, { draft });
  await bothShow(['Hôm trước']);
  const devices = listDevices(station.db()).map((d) => d.id);
  const file = writeBackup(station.db(), `${station.dir}-backup`, 'daily', station.now());

  await save(ofBinh, { cardId: id, expectedRev: 1, draft: { ...draft, title: 'Đã sửa' } });
  await save(ofAn, { draft: { ...draft, title: 'Thẻ mới' } });
  await bothShow(['Đã sửa', 'Thẻ mới']);

  await station.stop();
  for (const app of [an, binh]) await app.untilConnection('offline');
  expect(restoreBackup(station.dir, file, station.now()).toInviteAgain).toEqual([]);
  station.requests.length = 0;
  await station.start();
  // Trước khi hai app kịp nối lại, trạm đã có nhiều thay đổi hơn số cuối chúng từng nhận: chỉ so số thì tưởng là còn khớp.
  const [device] = listDevices(station.db());
  const author = { memberId: device?.memberId ?? '', deviceId: device?.id ?? '' };
  for (const title of ['Một', 'Hai', 'Ba']) {
    const command = { commandId: newId(station.now()), name: 'card.create' as const, input: { projectId: shared, draft: { ...draft, title } } };
    expect(applyCommand({ db: station.db(), now: station.now(), author }, command)).toMatchObject({ ok: true });
  }
  await bothShow(['Hôm trước', 'Một', 'Hai', 'Ba']);
  for (const app of [an, binh]) await app.untilConnection('online');
  expect([listDevices(station.db()).map((d) => d.id), station.requests.filter((r) => r.includes('/join'))]).toEqual([devices, []]);

  // Số bản cũ sau lúc chụp không còn nghĩa: sửa theo bản đã khôi phục thì được.
  await save(ofBinh, { cardId: id, expectedRev: 1, draft: { ...draft, title: 'Sửa sau khôi phục' } });
  await bothShow(['Sửa sau khôi phục', 'Một', 'Hai', 'Ba']);
  expect([...station.errors, ...an.errors, ...binh.errors]).toEqual([]);
}, 150_000);
