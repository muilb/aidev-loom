// T-17-97: làm tiếp ngay trên thẻ vừa lưu, trạm và app thật (F17 R24, R28). Không chỗ nào chờ bảng cập nhật giữa hai lệnh.
import type { ApiOutput, CardDraft } from '@aidev/contracts';
import { listDevices } from '@aidev/station-board';
import { expect, it } from 'vitest';
import { type App, stationProject, twoApps } from './office.ts';

const DRAFT = { title: 'Nút xuất', request: 'Thêm nút xuất', workflow: 'implement', size: 'S', mode: 'self' } as const;

async function office() {
  const { station, an, binh } = await twoApps();
  const shared = stationProject(station, 'WEB', null);
  const seat = (app: App) => {
    const projectId = app.addProject('web', null, shared);
    const card = async (id: string) => (await app.query<ApiOutput<'board.get'>>('board.get', { projectId })).board?.cards.find((c) => c.card.id === id)?.card;
    return {
      card, rev: async (id: string) => (await card(id))?.rev,
      run: <T>(name: string, input: object) => app.command<T>(`board.${name}`, { projectId, ...input }),
      refused: (name: string, input: object) => app.refused('command', `board.${name}`, { projectId, ...input }),
    };
  };
  const [a, b] = [seat(an), seat(binh)];
  await Promise.all([a.card(''), b.card('')]);
  const draft: CardDraft = { ...DRAFT, criteria: ['Có nút'], assigneeId: listDevices(station.db()).find((d) => d.memberName === 'An')?.memberId ?? '' };
  return { station, a, b, draft, errors: () => [...station.errors, ...an.errors, ...binh.errors] };
}
type Office = Awaited<ReturnType<typeof office>>;

/** Tạo, sửa rồi chuyển, mỗi lệnh dùng số bản mà bảng đang có ngay lúc lệnh trước xong. */
async function straightOn({ a, draft }: Office): Promise<string> {
  await a.run('sprint.open', { sprint: { name: 'Sprint 1', goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' } });
  const { id: cardId } = await a.run<{ id: string }>('card.save', { draft });
  await a.run('card.save', { cardId, expectedRev: await a.rev(cardId), draft: { ...draft, title: 'Nút xuất CSV' } });
  await a.run('card.move', { cardId, expectedRev: await a.rev(cardId), to: 'ready' });
  expect(await a.card(cardId)).toMatchObject({ title: 'Nút xuất CSV', state: 'ready' });
  return cardId;
}

it('R28: lưu thẻ rồi sửa, chuyển ngay → không bị báo là thẻ vừa được sửa ở nơi khác', async () => {
  const t = await office();
  await straightOn(t);
  expect(t.errors()).toEqual([]);
});

it('R24: luồng nghe không nối được mà lệnh vẫn gửi được → vẫn làm tiếp ngay được', async () => {
  const t = await office();
  await t.station.stop();
  t.station.gate.pass = (request, next) => (request.url.pathname.includes('/changes') ? new Promise(() => undefined) : next());
  await t.station.start();
  await straightOn(t);
}, 30_000);

it('AC-17-29: người khác vừa sửa thật → vẫn báo như cũ, không ghi đè', async () => {
  const t = await office();
  const { a, b, draft } = t;
  const cardId = await straightOn(t);
  const seen = await a.rev(cardId);
  await expect.poll(() => b.rev(cardId)).toBe(seen);
  await b.run('card.save', { cardId, expectedRev: seen, draft: { ...draft, title: 'Bình sửa' } });
  expect(await a.refused('card.save', { cardId, expectedRev: seen, draft: { ...draft, title: 'An sửa' } })).toBe('card_changed');
  expect(await b.card(cardId)).toMatchObject({ title: 'Bình sửa', state: 'ready' });
});
