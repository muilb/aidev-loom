// T-17-97: lệnh xong thì bảng trên máy đã có thay đổi đó (F17 R24, R28). Số của trạm giả lúc đầu là 5.
import { kernelEnv } from '@aidev/kernel/testing';
import type { StationChange } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATCH_UP_MS, createCatchUp, SETTLE_MS } from '../src/catch-up.ts';
import { createWatches } from '../src/watches.ts';
import { ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

const AT = { projectId: LOCAL, cardId: card(1).card.id };

/** Mỗi lệnh làm trạm có thẻ 1 ở bản kế tiếp, và trạm đẩy tin sau `late` ms; `null` = không đẩy, `muted` = luồng tin không nối được. */
async function setup(late: number | null | 'muted') {
  const s = await station();
  s.mutesChanges = late === 'muted';
  s.board = board([card(1)], { seq: 4 });
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: (id) => (id === LOCAL ? { remote: null, linkedId: ID } : undefined), link: () => true });
  await e.until('online');
  await env.call('board.get', { projectId: LOCAL });
  const seq = async () => (await env.call('board.get', { projectId: LOCAL, opened: false })).board?.seq;
  if (late === 'muted') s.board = board([card(1)]);
  else {
    // Có tin đầu tiên thì mới chắc luồng đã nối.
    await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 4000 });
    s.board = board([card(1)]);
    s.push({ seq: 5, change: { type: 'card', ...card(1) } });
    await vi.waitFor(async () => expect(await seq()).toBe(5), { timeout: 4000 });
  }
  s.onCommand = () => {
    if (!s.board) return;
    s.seq = s.board.seq + 1;
    const next = card(1, { rev: (s.board.cards[0]?.card.rev ?? 0) + 1 });
    s.board = { ...s.board, seq: s.seq, cards: [next] };
    const change: StationChange = { seq: s.seq, change: { type: 'card', ...next } };
    if (typeof late === 'number') setTimeout(() => s.push(change), late);
  };
  /** Chạy một lệnh, rồi đọc bản ngay lúc lệnh xong, không chờ thêm. */
  async function after(name: 'board.card.save' | 'board.card.move' | 'board.card.comment', input: object) {
    const from = Date.now();
    await env.call(name, input as never);
    const ms = Date.now() - from;
    const now = (await env.call('board.get', { projectId: LOCAL, opened: false })).board;
    return { seq: now?.seq, rev: now?.cards[0]?.card.rev, ms };
  }
  const loads = () => s.paths().filter((p) => p.endsWith('/board')).length;
  return { s, env, after, loads };
}
const draft = { title: 'Lọc', request: '', criteria: [], workflow: 'implement', size: null, mode: 'self', assigneeId: null };

it('R28: trạm đẩy tin trễ sau câu trả lời → lệnh xong thì bảng đã có bản mới, không phải tải lại', async () => {
  const { after, loads } = await setup(150);
  expect(await after('board.card.save', { ...AT, expectedRev: 1, draft })).toMatchObject({ seq: 6, rev: 2 });
  expect(await after('board.card.move', { ...AT, expectedRev: 2, to: 'ready' })).toMatchObject({ seq: 7, rev: 3 });
  expect(await after('board.card.comment', { ...AT, text: 'Xong chưa?' })).toMatchObject({ seq: 8 });
  expect(loads()).toBe(1);
});

it('R24: lệnh gửi được mà không có tin nào tới → tải lại bảng rồi mới xong; lệnh sau vẫn được nghe như thường', async () => {
  const t = await setup(null);
  const saved = await t.after('board.card.save', { ...AT, expectedRev: 1, draft });
  expect(saved).toMatchObject({ seq: 6, rev: 2 });
  expect(saved.ms).toBeGreaterThanOrEqual(CATCH_UP_MS - 50);
  expect(t.loads()).toBe(2);
  await vi.waitFor(() => expect(t.s.paths().filter((p) => p.includes('/changes')).at(-1)).toContain('after=6'), { timeout: 4000 });
});

it('R24: biết luồng tin không nối được → tải lại đúng một lần', async () => {
  const t = await setup('muted');
  expect(await t.after('board.card.save', { ...AT, expectedRev: 1, draft })).toMatchObject({ seq: 6, rev: 2 });
  expect(t.loads()).toBe(2);
});

it('R24: luồng tin đứt lúc đang chờ → có bản mới ngay, không đợi hết hạn chờ', async () => {
  const t = await setup(null);
  const change = t.s.onCommand;
  t.s.onCommand = () => (change(), setTimeout(() => t.s.streams.forEach((r) => r.end()), 100));
  const saved = await t.after('board.card.save', { ...AT, expectedRev: 1, draft });
  expect(saved).toMatchObject({ seq: 6, rev: 2 });
  expect(saved.ms).toBeLessThan(CATCH_UP_MS);
});

it('không tải lại được → lệnh vẫn là đã xong, và không chờ mãi', async () => {
  const t = await setup(null);
  const change = t.s.onCommand;
  t.s.onCommand = () => (change(), setTimeout(() => (t.s.refuse = 'internal'), 200));
  const moved = await t.after('board.card.move', { ...AT, expectedRev: 1, to: 'ready' });
  expect(moved).toMatchObject({ seq: 5, rev: 1 });
  expect(moved.ms).toBeLessThan(SETTLE_MS + 1000);
});

it('R32: trạm vừa khôi phục nên số đếm lại từ đầu → chỉ tải lại một lần', async () => {
  const t = await setup(null);
  t.s.onCommand = () => {
    t.s.seq = 900;
    t.s.board = board([card(1, { rev: 9 })], { epoch: ID, seq: 2 });
  };
  expect(await t.after('board.card.move', { ...AT, expectedRev: 1, to: 'ready' })).toMatchObject({ seq: 2, rev: 9 });
  expect(t.loads()).toBe(2);
});

it('lệnh của project khác, hoặc chưa mở bảng nào → không chờ gì', async () => {
  const t = await setup(null);
  t.s.onCommand = () => void (t.s.seq = 50);
  expect((await t.after('board.card.move', { ...AT, cardId: card(7).card.id, expectedRev: 1, to: 'ready' })).ms).toBeLessThan(CATCH_UP_MS);
  expect(t.loads()).toBe(1);
});

/** Đồng hồ giả: chỉ xét lúc nào thì xong, không có trạm. Lệnh vừa trả số 6, bảng trên máy đang ở số 5. */
describe('chờ bao lâu', () => {
  afterEach(() => void vi.useRealTimers());

  function waiting(stream: 'live' | 'waiting', load: () => Promise<void> = () => Promise.resolve()) {
    vi.useFakeTimers();
    const local = { ...board([card(1)]) };
    const watches = createWatches();
    const w = watches.of(LOCAL, ID);
    w.stream = stream;
    const open = vi.fn(() => load().then(() => void (local.seq = 6)));
    const catchUp = createCatchUp(watches, { read: () => local } as never, open);
    catchUp.expect({ projectId: ID }, 6);
    const done = vi.fn();
    void catchUp.settled(LOCAL).then(done);
    return { w, open, done, push: () => ((local.seq = 6), w.moved()) };
  }

  it('tin tới → xong ngay, không đợi hết hạn', async () => {
    const t = waiting('live');
    await vi.advanceTimersByTimeAsync(CATCH_UP_MS / 2);
    expect(t.done).not.toHaveBeenCalled();
    t.push();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.done).toHaveBeenCalledOnce();
    expect(t.open).not.toHaveBeenCalled();
  });

  it('không có tin → tải lại đúng lúc hết hạn', async () => {
    const t = waiting('live');
    await vi.advanceTimersByTimeAsync(CATCH_UP_MS - 1);
    expect(t.open).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.open).toHaveBeenCalledOnce();
    expect(t.done).toHaveBeenCalledOnce();
  });

  it('luồng tin không nối, hoặc đứt lúc đang chờ → tải lại ngay', async () => {
    const off = waiting('waiting');
    await vi.advanceTimersByTimeAsync(0);
    expect(off.open).toHaveBeenCalledOnce();
    const cut = waiting('live');
    await vi.advanceTimersByTimeAsync(100);
    cut.w.stream = 'waiting';
    cut.w.moved();
    await vi.advanceTimersByTimeAsync(0);
    expect(cut.open).toHaveBeenCalledOnce();
    expect(cut.done).toHaveBeenCalledOnce();
  });

  it('tải lại mãi không xong → trả lời đúng hạn', async () => {
    const t = waiting('waiting', () => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    expect(t.done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.done).toHaveBeenCalledOnce();
  });
});
