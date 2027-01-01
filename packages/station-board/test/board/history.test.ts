// AC-17-31, R34: lịch sử của trạm.
import { CardLogSchema, STATION_COMMANDS, STATION_LIMITS, type StationCommandName, SUGGESTED_CRITERIA_FIELD } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { AN, BINH, draft, sprint, station } from './station.ts';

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
    { seq: 3, at: 1_000, ...AN, action: 'card.create', fields: Object.keys(draft()), ...rest },
    { seq: 4, at: 2_000, ...BINH, action: 'card.update', fields: ['title', 'size'], ...rest },
    { seq: 5, at: 3_000, ...AN, action: 'card.move', fields: ['sprintId', 'state', 'position'], moved: { from: 'backlog', to: 'ready' }, reason: null },
    { seq: 6, at: 3_000, ...BINH, action: 'card.comment', fields: [], ...rest },
  ]);
  expect(log.comments).toMatchObject([{ memberId: BINH.memberId, at: 3_000, text: 'Nhớ múi giờ', fromStaleClaim: false }]);
});

it('AC-17-31: mọi lệnh ghi được của trạm đều để lại dòng lịch sử, đúng người, máy và lúc gửi', () => {
  const s = station();
  const lines = () => s.db.prepare('SELECT seq, kind, card_id AS cardId, member_id AS memberId, device_id AS deviceId, at, action FROM changes ORDER BY seq').all<{ seq: number; kind: string; cardId: string | null; action: string }>();
  const done = new Set<string>(['project.create']);
  expect(lines()).toMatchObject([{ ...AN, at: 1_000, action: 'project.create' }]);
  /** Chạy một lệnh; trả câu trả lời, sau khi đã so các dòng mới của nó: `[loại, thẻ]`. */
  const run = (who: typeof AN, name: StationCommandName, input: object, ...expected: [string, (string | null)?][]) => {
    const before = lines().length;
    s.clock.now += 1_000;
    const reply = s.ok(who, name, input);
    const added = lines().slice(before);
    expect(added, name).toMatchObject(expected.map(([kind, cardId = null]) => ({ kind, cardId, ...who, at: s.clock.now })));
    expect(added.filter((l) => l.action === name).length, name).toBeGreaterThan(0);
    expect(added.at(-1)?.seq, name).toBe(reply.seq);
    done.add(name);
    return reply;
  };
  const { projectId } = s;
  const sprintId = run(AN, 'sprint.open', { projectId, sprint: sprint() }, ['sprint']).createdId;
  const [a = '', b = ''] = [1, 2].map(() => run(BINH, 'card.create', { projectId, draft: draft() }, ['card', expect.any(String) as string]).createdId);
  run(BINH, 'card.update', { cardId: a, expectedRev: 1, draft: draft({ title: 'Tên mới' }) }, ['card', a]);
  run(BINH, 'card.order', { cardId: b, afterId: null }, ['card', b]);
  for (const [id, rev] of [[a, 2], [b, s.card(b).rev]] as const) run(AN, 'card.move', { cardId: id, expectedRev: rev, to: 'ready' }, ['card', id]);
  const claim = () => run(AN, 'card.claim', { cardId: a, expectedRev: s.card(a).rev }, ['card', a]).claimToken;
  run(AN, 'card.release', { cardId: a, claimToken: claim(), reason: 'Bận' }, ['card', a]);
  const claimToken = claim();
  const work = { branch: 'aidev/an/1', commit: 'a'.repeat(40), checks: null };
  run(AN, 'card.progress', { cardId: a, claimToken, step: 'code', waitingApproval: false, blocked: null, ...work }, ['card', a]);
  run(AN, 'card.submit', { cardId: a, claimToken, prUrl: 'https://example.test/pull/1', ...work }, ['card', a]);
  run(BINH, 'card.comment', { cardId: a, text: 'Đẹp' }, ['comment', a]);
  run(BINH, 'card.review', { cardId: a, expectedRev: s.card(a).rev, rework: null }, ['card', a]);
  // Đóng sprint: một dòng cho sprint cũ, một cho sprint mới, và một cho từng thẻ bị dời.
  run(BINH, 'sprint.close', { sprintId, toBacklog: [b], toNext: [], next: sprint('Sprint 2') }, ['sprint'], ['sprint'], ['card', b]);
  expect([...done].sort()).toEqual(Object.keys(STATION_COMMANDS).sort());
});

it('T-17-68: đọc từng trang từ một số → đủ mọi dòng của thẻ, đúng thứ tự, không lẫn thẻ khác; không có số thì là các dòng mới nhất', () => {
  const s = station();
  const [{ id }, other] = [s.newCard(), s.newCard()];
  const max = STATION_LIMITS.cardLog;
  const seqs = Array.from({ length: max + 5 }, (_, i) => (s.ok(BINH, 'card.comment', { cardId: other.id, text: 'khác' }), s.ok(AN, 'card.comment', { cardId: id, text: `${i}` }).seq));
  const pages = [s.log(id, 0), s.log(id, seqs[max - 2])].map((p) => CardLogSchema.parse(p));
  expect(pages.map((p) => [p.comments.length, p.history.length])).toEqual([[0, max], [0, 6]]);
  expect(pages.flatMap((p) => p.history.map((h) => h.seq)).slice(1)).toEqual(seqs);
  expect(s.log(id).history.map((h) => h.seq)).toEqual(seqs.slice(-max));
});

it('lệnh hỏng giữa chừng → không để lại phần nào', () => {
  const s = station();
  const { id } = s.newCard();
  s.db.exec("CREATE TRIGGER hong BEFORE INSERT ON changes BEGIN SELECT RAISE(ABORT, 'hỏng'); END");
  expect(() => s.send(AN, 'card.comment', { cardId: id, text: 'Chưa ghi được' })).toThrow('hỏng');
  expect(s.log(id).comments).toEqual([]);
});

it('T-17-94 (R49): nhận điều kiện xong từ gợi ý → lịch sử có dấu AI đề xuất; dòng không có trong thẻ → từ chối, không đổi gì', () => {
  const s = station();
  const { id } = s.newCard();
  const criteria = ['Lọc được theo ngày', 'Nhớ lựa chọn'];
  const save = (expectedRev: number, over: object, suggested?: string[]) => ({ cardId: id, expectedRev, draft: draft({ criteria, ...over }), ...(suggested && { suggested }) });
  expect(s.refused(BINH, 'card.update', save(1, {}, ['Nhớ lựa chọn', 'Dòng lạ']))).toEqual({ code: 'invalid_input' });
  expect(s.card(id)).toMatchObject({ rev: 1, criteria: ['Lọc được theo ngày'] });
  s.ok(BINH, 'card.update', save(1, {}, ['Nhớ lựa chọn']));
  // Dòng đã có sẵn trên thẻ, hay sửa tay: không có dấu.
  s.ok(AN, 'card.update', save(2, { title: 'B' }, ['Nhớ lựa chọn']));
  s.ok(AN, 'card.update', save(3, { title: 'B', criteria: ['Tự viết'] }));
  const log = CardLogSchema.parse(s.log(id)).history.slice(1);
  expect(log.map((h) => [h.memberId, h.fields])).toEqual([
    [BINH.memberId, ['criteria', SUGGESTED_CRITERIA_FIELD]], [AN.memberId, ['title']], [AN.memberId, ['criteria']],
  ]);
});
