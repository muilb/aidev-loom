// Lớp dữ liệu của màn Bảng việc (T-17-18): engine giả phần đọc và nối trạm, bộ lọc của sidebar. Dữ liệu ra đều qua schema của
// contracts vì gọi qua `createFakeEngine`.
import type { BoardTopicEvent } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { defaultFakeBoard, FAKE_JOINED, FAKE_MEMBERS, fakeId } from '../src/screens/board/fake-data.ts';
import { FAKE_FINGERPRINT, type FakeBoardOptions } from '../src/screens/board/fake-store.ts';
import { createFakeBoard } from '../src/screens/board/fake.ts';
import { sortSprints, visibleCards } from '../src/screens/board/filter.ts';
import { FAKE_PROJECT_IDS } from '../src/screens/projects/fake.ts';

const { webShop: projectId, api } = FAKE_PROJECT_IDS;

function setup(opts: FakeBoardOptions = {}) {
  const events: BoardTopicEvent[] = [];
  const fake = createFakeBoard({ emit: (e) => events.push(...e), ...opts });
  return { engine: createFakeEngine({ handlers: fake.handlers }), fake, events };
}
const reason = (r: string) => ({ error: { reason: r } });

describe('engine giả của bảng việc: đọc và nối trạm', () => {
  it('đọc bảng, chi tiết thẻ và các thẻ đang chờ nhận; project chưa ghép → `board: null`', async () => {
    const { engine } = setup();
    expect((await engine.call('board.get', { projectId })).board?.cards).toHaveLength(6);
    expect((await engine.call('board.card', { projectId, cardId: fakeId('C', 11) })).local.needsPrLink).toBe(true);
    expect((await engine.call('board.acceptPreview', { projectId })).items.map((i) => i.cardId)).toEqual([fakeId('C', 12)]);
    expect(await engine.call('board.get', { projectId: api })).toEqual({ board: null, local: [], syncedAt: null });
  });

  it('phải xác nhận đúng dấu trước khi tham gia; ghép xong thì project không còn bị liệt kê hai lần', async () => {
    const joined: unknown[] = [];
    const { engine, events } = setup({ status: { connection: 'not_joined' }, boards: {}, onJoined: (j) => joined.push(j) });
    const address = 'https://tram.test:8443';
    const code = { code: '0'.repeat(26), deviceName: 'PC-AN' };
    await expect(engine.call('board.join', code)).rejects.toMatchObject(reason('cert_not_confirmed'));
    await expect(engine.call('board.confirmCert', { address, fingerprint: '0'.repeat(64) })).rejects.toMatchObject(reason('cert_changed'));
    await engine.call('board.confirmCert', { address, fingerprint: FAKE_FINGERPRINT });
    await engine.call('board.join', code);
    expect(joined).toEqual([FAKE_JOINED]);
    expect((await engine.call('board.projects', { projectId: api })).suggestedId).toBe(fakeId('P', 2));
    await engine.call('board.linkProject', { projectId: api, target: { stationProjectId: fakeId('P', 2) } });
    expect(await engine.call('board.projects', { projectId: api })).toMatchObject({ items: [{ key: 'API' }], linkedId: fakeId('P', 2), suggestedId: null });
    expect(events.map((e) => e.type)).toEqual(['status', 'changed']);
  });

  it('mất kết nối: vẫn xem được bảng, không có bình luận và lịch sử, không ghép được', async () => {
    const { engine, fake } = setup();
    fake.setStatus({ connection: 'offline' });
    expect((await engine.call('board.get', { projectId })).board).not.toBeNull();
    expect((await engine.call('board.card', { projectId, cardId: fakeId('C', 9) })).log).toBeNull();
    await expect(engine.call('board.linkProject', { projectId, target: null })).rejects.toMatchObject(reason('station_offline'));
  });
});

describe('bộ lọc của sidebar', () => {
  const { cards, sprints } = defaultFakeBoard();
  const numbers = (...a: Parameters<typeof visibleCards>) => visibleCards(...a).map((c) => c.card.number);

  it('sprint đang mở đứng đầu; Backlog luôn hiện; "Việc của tôi" cần biết mình là ai', () => {
    expect(sortSprints(sprints).map((s) => s.name)).toEqual(['Sprint 3', 'Sprint 2']);
    expect(numbers(cards, { sprintId: fakeId('S', 2), mine: false }, null)).toEqual([14, 5]);
    expect(numbers(cards, { sprintId: null, mine: true }, FAKE_MEMBERS.an)).toEqual([12, 11, 7, 5]);
    expect(numbers(cards, { sprintId: null, mine: true }, null)).toEqual([]);
  });
});
