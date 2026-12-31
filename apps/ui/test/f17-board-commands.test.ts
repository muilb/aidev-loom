// Lệnh ghi của engine giả (T-17-18): đi hết đường của một thẻ và các lần bị từ chối mà màn hình phải xử lý.
import { DEFAULT_CARD_WORKFLOW, type BoardTopicEvent, type CardDraft } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { FAKE_MEMBERS, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';

const { webShop: projectId } = FAKE_PROJECT_IDS;
const draft: CardDraft = { title: 'Việc mới', request: 'Thêm nút', criteria: ['Có nút'], workflow: DEFAULT_CARD_WORKFLOW, size: 'S', mode: 'self', assigneeId: FAKE_MEMBERS.an };
const next = { name: 'Sprint 4', goal: '', startsOn: '2027-01-16', endsOn: '2027-01-30' };

function setup() {
  const events: BoardTopicEvent[] = [];
  const fake = createFakeBoard({ emit: (e) => events.push(...e) });
  const engine = createFakeEngine({ handlers: fake.handlers });
  const card = async (cardId: string) => engine.call('board.card', { projectId, cardId });
  const at = async (cardId: string) => ({ projectId, cardId, expectedRev: (await card(cardId)).card.rev });
  return { engine, fake, events, card, at };
}
const reason = (r: string) => ({ error: { reason: r } });

describe('engine giả của bảng việc: lệnh ghi', () => {
  it('việc tự làm: tạo → sẵn sàng → bắt đầu → dán link PR → chờ review; người phụ trách không tự xác nhận xong', async () => {
    const { engine, card, at, events } = setup();
    const { id } = await engine.call('board.card.save', { projectId, draft });
    await engine.call('board.card.move', { ...(await at(id)), to: 'ready' });
    expect(await engine.call('board.card.start', await at(id))).toEqual({ sessionId: null });
    expect((await card(id)).local.needsPrLink).toBe(true);
    await engine.call('board.card.setPrLink', { projectId, cardId: id, prUrl: 'https://example.test/pull/1' });
    const done = await card(id);
    expect(done).toMatchObject({ card: { state: 'review' }, claim: null });
    expect(done.log?.history.map((h) => h.moved?.to)).toEqual(['ready', 'doing', 'review']);
    await expect(engine.call('board.card.review', { ...(await at(id)), verdict: 'done', confirmed: true })).rejects.toMatchObject(reason('transition_not_allowed'));
    expect(events.every((e) => e.type === 'changed' && e.projectId === projectId)).toBe(true);
  });

  it('review thẻ của người khác: "Cần sửa" giữ PR cũ, thẻ về "Sẵn sàng"', async () => {
    const { engine, card, at } = setup();
    const id = fakeId('C', 9);
    await engine.call('board.card.review', { ...(await at(id)), verdict: 'rework', reason: 'Thiếu test' });
    expect((await card(id)).card).toMatchObject({ state: 'ready', prUrl: null, rework: [{ reason: 'Thiếu test', prUrl: 'https://example.test/web-shop/pull/9' }] });
  });

  it('nhận thẻ rồi thẻ bị sửa ở máy khác → cần nhận lại; lưu bằng số bản cũ bị từ chối', async () => {
    const { engine, fake, card, at } = setup();
    const id = fakeId('C', 12);
    const { items } = await engine.call('board.acceptPreview', { projectId });
    const accept = { projectId, items: items.flatMap(({ cardId, contentHash, fromBase, workflow }) => (workflow ? [{ cardId, contentHash, fromBase, workflow }] : [])) };
    expect(await engine.call('board.card.accept', accept)).toEqual({ accepted: [id], changed: [] });
    const old = await at(id);
    fake.editElsewhere(projectId, id, { request: 'Yêu cầu khác' });
    expect((await card(id)).local.accept).toBe('stale');
    expect(await engine.call('board.card.accept', accept)).toEqual({ accepted: [], changed: [id] });
    await expect(engine.call('board.card.save', { ...old, draft })).rejects.toMatchObject(reason('card_changed'));
    await expect(engine.call('board.card.start', await at(id))).rejects.toMatchObject(reason('not_accepted'));
  });

  it('sprint: không mở được hai sprint; đóng thì phải nêu đủ thẻ chưa xong', async () => {
    const { engine, card } = setup();
    const [c12, c11, c9] = [fakeId('C', 12), fakeId('C', 11), fakeId('C', 9)];
    const close = { projectId, sprintId: fakeId('S', 3), next };
    await expect(engine.call('board.sprint.open', { projectId, sprint: next })).rejects.toMatchObject(reason('sprint_already_open'));
    await expect(engine.call('board.sprint.close', { ...close, toBacklog: [c12], toNext: [] })).rejects.toMatchObject(reason('sprint_cards'));
    await expect(engine.call('board.sprint.close', { ...close, toBacklog: [c11], toNext: [c12, c9] })).rejects.toMatchObject(reason('sprint_cards'));
    await engine.call('board.sprint.close', { ...close, toBacklog: [c12], toNext: [c11, c9] });
    expect((await card(c12)).card).toMatchObject({ state: 'backlog', sprintId: null });
    // Thẻ đang làm giữ nguyên máy (AC-17-25).
    expect((await card(c11)).claim).not.toBeNull();
    expect((await engine.call('board.get', { projectId })).board?.sprints.map((s) => s.state)).toEqual(['closed', 'closed', 'open']);
  });

  it('đổi thứ tự trong cột không đổi số bản; mất kết nối thì không ghi được', async () => {
    const { engine, fake, card, at } = setup();
    const { id } = await engine.call('board.card.save', { projectId, draft });
    await engine.call('board.card.move', { projectId, cardId: id, afterId: null });
    expect((await card(id)).card).toMatchObject({ position: 0, rev: 1 });
    expect((await card(fakeId('C', 14))).card).toMatchObject({ position: 1, rev: 1 });
    const input = { ...(await at(id)), draft };
    fake.setStatus({ connection: 'offline' });
    await expect(engine.call('board.card.save', input)).rejects.toMatchObject(reason('station_offline'));
  });
});
