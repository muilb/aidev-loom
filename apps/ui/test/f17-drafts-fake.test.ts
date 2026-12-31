// Engine giả của việc tạo thẻ từ danh sách nháp (F17 R45; T-17-88).
import type { ApiInput, BoardTopicEvent, DraftSource } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { defaultFakeBoard, fakeId } from '../src/screens/board/fake-data.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';

const { webShop: projectId } = FAKE_PROJECT_IDS;
const source: DraftSource = { kind: 'chat', sessionId: fakeId('T', 1), stepRunId: fakeId('T', 2), turn: 1 };
type Cards = ApiInput<'board.drafts.create'>['cards'];
const cards = (...titles: string[]): Cards => titles.map((title, index) => ({ index, draft: { title, request: '', criteria: [], workflow: 'implement', size: null, mode: 'agent', assigneeId: null } }));

function setup(onEvent?: (e: BoardTopicEvent, fake: ReturnType<typeof createFakeBoard>) => void) {
  const board = defaultFakeBoard();
  const fake: ReturnType<typeof createFakeBoard> = createFakeBoard({ boards: { [projectId]: board }, emit: (events) => events.forEach((e) => onEvent?.(e, fake)) });
  const engine = createFakeEngine({ handlers: fake.handlers });
  const now = async () => (await engine.call('board.drafts.get', { projectId, source })).send;
  const create = (c: Cards) => engine.call('board.drafts.create', { projectId, source, confirmed: true, cards: c });
  const settled = (state: string) => vi.waitFor(async () => expect((await now())?.state).toBe(state));
  const titles = () => board.cards.map((c) => c.card.title);
  return { board, fake, now, create, settled, titles };
}

describe('engine giả của thẻ nháp', () => {
  it('AC-17-56: đứt nối giữa chừng rồi tạo tiếp → đủ thẻ, không lặp', async () => {
    let cut = false;
    const env = setup((e, fake) => {
      if (e.type !== 'drafts' || cut) return;
      cut = true;
      fake.setStatus({ connection: 'offline' });
    });
    const all = cards('Một', 'Hai', 'Ba');
    expect(await env.now()).toBeNull();
    await env.create(all);
    await env.settled('stopped');
    expect(await env.now()).toMatchObject({ reason: 'station_offline', items: [{ step: 'created' }, { step: 'sent' }, { step: 'waiting' }] });
    env.fake.setStatus({ connection: 'online' });
    await env.create(all);
    await env.settled('finished');
    expect(env.titles().slice(-3)).toEqual(['Một', 'Hai', 'Ba']);
  });

  it('F17 R45: trùng tiêu đề thì dừng và nêu thẻ trùng; đồng ý thì tạo', async () => {
    const env = setup();
    const all = cards('Một', 'Xuất CSV');
    await env.create(all);
    await env.settled('stopped');
    expect(await env.now()).toMatchObject({ reason: 'draft_same_title', items: [{ step: 'created' }, { step: 'waiting', same: [fakeId('C', 14)] }] });
    await env.create(all.map((c) => ({ ...c, allowSameTitle: true })));
    await env.settled('finished');
    expect(env.titles().filter((t) => t === 'Xuất CSV')).toHaveLength(2);
  });

  it('đang gửi mà gọi lần nữa → `drafts_sending`', async () => {
    const env = setup();
    await env.create(cards('Một'));
    await expect(env.create(cards('Một'))).rejects.toMatchObject({ error: { reason: 'drafts_sending' } });
    await env.settled('finished');
  });
});
