// AC-17-25 (phần trạm), F17 R8.
import { SprintSchema, type Card } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { readSprint } from '../../src/store/sprints.ts';
import { AN, BINH, sprint, station } from './station.ts';

/** Sprint đang mở có ba thẻ "Sẵn sàng". */
function planned() {
  const s = station();
  const sprintId = s.openSprint();
  const cards = ['A', 'B', 'C'].map((title) => s.ok(AN, 'card.move', { cardId: s.newCard({ title }).id, expectedRev: 1, to: 'ready' }).card as Card);
  return { ...s, sprintId, ids: cards.map((c) => c.id) as [string, string, string] };
}

it('AC-17-25: mở sprint khi chưa có; đang có sprint mở thì sprint thứ hai bị từ chối', () => {
  const s = station();
  const id = s.openSprint();
  expect(SprintSchema.parse(readSprint(s.db, id))).toEqual({ ...sprint(), id, projectId: s.projectId, state: 'open' });
  expect(s.refused(BINH, 'sprint.open', { projectId: s.projectId, sprint: sprint('Sprint 2') }).code).toBe('sprint_already_open');
  const other = s.ok(AN, 'project.create', { key: 'API', name: 'api', repoUrl: null }).createdId;
  s.ok(AN, 'sprint.open', { projectId: other, sprint: sprint() });
  expect(s.refused(AN, 'sprint.open', { projectId: 'Z'.repeat(26), sprint: sprint() }).code).toBe('not_found');
});

it('AC-17-25: đóng sprint, một thẻ về backlog, hai thẻ sang sprint sau; thẻ đang làm giữ nguyên trạng thái, máy và mã giữ', () => {
  const s = planned();
  const [a, b, c] = s.ids;
  s.force(b, 'doing');
  s.db.prepare('INSERT INTO claims (token, card_id, member_id, device_id, claimed_at, last_seen_at) VALUES (?, ?, ?, ?, 1, 1)').run('ma-giu', b, AN.memberId, AN.deviceId);
  const claims = () => s.db.prepare('SELECT * FROM claims').all();
  const before = claims();

  const reply = s.ok(BINH, 'sprint.close', { sprintId: s.sprintId, toBacklog: [a], toNext: [b, c], next: sprint('Sprint 2') });
  const nextId = reply.createdId as string;
  expect([readSprint(s.db, s.sprintId)?.state, readSprint(s.db, nextId)]).toMatchObject(['closed', { state: 'open', name: 'Sprint 2' }]);
  expect(s.card(a)).toMatchObject({ state: 'backlog', sprintId: null });
  expect(s.card(b)).toMatchObject({ state: 'doing', sprintId: nextId });
  expect(s.card(c)).toMatchObject({ state: 'ready', sprintId: nextId });
  expect(claims()).toEqual(before);
  expect(s.log(a).history.at(-1)).toMatchObject({ ...BINH, action: 'sprint.close', moved: { from: 'ready', to: 'backlog' } });
  expect(s.log(b).history.at(-1)).toMatchObject({ seq: expect.any(Number), action: 'sprint.close', fields: ['sprintId'], moved: null });
  expect(s.log(c).history.at(-1)?.seq).toBe(reply.seq);
});

it('R8: thẻ xong và đã huỷ ở lại sprint cũ, không phải nêu; không mở sprint sau cũng được', () => {
  const s = planned();
  const [a, b, c] = s.ids;
  s.force(b, 'done');
  s.force(c, 'cancelled');
  expect(s.ok(AN, 'sprint.close', { sprintId: s.sprintId, toBacklog: [a], toNext: [], next: null }).createdId).toBeUndefined();
  expect([s.card(b).sprintId, s.card(c).sprintId]).toEqual([s.sprintId, s.sprintId]);
  expect(s.refused(AN, 'sprint.close', { sprintId: s.sprintId, toBacklog: [], toNext: [], next: null }).code).toBe('not_found');
  s.ok(AN, 'sprint.open', { projectId: s.projectId, sprint: sprint('Sprint 2') });
});

it('AC-17-25, R8: thiếu thẻ, nêu hai lần, thẻ lạ, hoặc đưa thẻ đã bắt đầu về backlog → `sprint_cards`, không đổi gì', () => {
  const s = planned();
  const [a, b, c] = s.ids;
  s.force(b, 'doing');
  s.force(c, 'review');
  const loose = s.newCard().id;
  const next = sprint('Sprint 2');
  for (const [toBacklog, toNext] of [
    [[a], [b]], [[a], [a, b, c]], [[], [a, b, c, c]], [[a, loose], [b, c]], [[loose], [b, c]], [[a, b], [c]], [[a, c], [b]],
  ]) {
    expect(s.refused(AN, 'sprint.close', { sprintId: s.sprintId, toBacklog, toNext, next }).code, JSON.stringify([toBacklog, toNext])).toBe('sprint_cards');
  }
  expect(readSprint(s.db, s.sprintId)?.state).toBe('open');
  expect(s.ids.map((id) => s.card(id).rev)).toEqual([2, 2, 2]);
});
