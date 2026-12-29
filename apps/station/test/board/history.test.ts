// AC-17-31, R34: lịch sử của trạm.
import { CardLogSchema } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { AN, BINH, draft, station } from './station.ts';

it('AC-17-31: mỗi thay đổi một dòng, có người, máy, lúc và phần đã đổi; lệnh bị từ chối không ghi dòng nào', () => {
  const s = station();
  s.openSprint();
  const { id } = s.newCard();
  s.clock.now = 2_000;
  s.ok(BINH, 'card.update', { cardId: id, expectedRev: 1, draft: draft({ title: 'Tên mới', size: 'M' }) });
  s.refused(BINH, 'card.update', { cardId: id, expectedRev: 1, draft: draft() });
  s.clock.now = 3_000;
  s.ok(AN, 'card.move', { cardId: id, expectedRev: 2, to: 'ready' });
  s.ok(BINH, 'card.comment', { cardId: id, text: ' Nhớ múi giờ ' });

  const log = CardLogSchema.parse(s.log(id));
  const rest = { moved: null, reason: null };
  expect(log.history).toEqual([
    { seq: 2, at: 1_000, ...AN, action: 'card.create', fields: Object.keys(draft()), ...rest },
    { seq: 3, at: 2_000, ...BINH, action: 'card.update', fields: ['title', 'size'], ...rest },
    { seq: 4, at: 3_000, ...AN, action: 'card.move', fields: ['sprintId', 'state', 'position'], moved: { from: 'backlog', to: 'ready' }, reason: null },
    { seq: 5, at: 3_000, ...BINH, action: 'card.comment', fields: [], ...rest },
  ]);
  expect(log.comments).toMatchObject([{ memberId: BINH.memberId, at: 3_000, text: 'Nhớ múi giờ', fromStaleClaim: false }]);
});

it('lệnh hỏng giữa chừng → không để lại phần nào', () => {
  const s = station();
  const { id } = s.newCard();
  s.db.exec("CREATE TRIGGER hong BEFORE INSERT ON changes BEGIN SELECT RAISE(ABORT, 'hỏng'); END");
  expect(() => s.send(AN, 'card.comment', { cardId: id, text: 'Chưa ghi được' })).toThrow('hỏng');
  expect(s.log(id).comments).toEqual([]);
});
