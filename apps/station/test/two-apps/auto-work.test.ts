// T-17-40, phần máy tự lấy thẻ: mức 1 với trạm thật và agent giả (F17 R12, R13, R14, R17; INV-22): chạy lần lượt, chạm từng giới hạn,
// tạm dừng, "Dừng hết".
import type { BoardStatus } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { type DeskOptions, NO_AGENT, type Seat, SLOW, team, type Turn } from './agents.ts';

const waiting = async (b: Seat) => (await b.app.query<BoardStatus>('board.status')).waiting;
const untilWaiting = (b: Seat, expected: BoardStatus['waiting']) => expect.poll(() => waiting(b), { timeout: SLOW }).toEqual(expected);
/** Session theo thứ tự tạo. */
const sessions = (b: Seat) => b.app.engine().services.db.prepare('SELECT id, state FROM sessions ORDER BY created_at, id').all<{ id: string; state: string }>();
/** Thứ tự các thẻ mà agent được giao, theo chữ `Việc N` trong yêu cầu. */
const order = (turns: readonly Turn[]) => [...new Set(turns.map((t) => /Việc \d/.exec(t.prompt)?.[0]))];

/** Máy của Bình ở mức 1, và cách tạo thẻ `Việc N` đã "Sẵn sàng". */
async function auto(options: DeskOptions = {}) {
  const t = await team();
  const b = await t.desk({ ...options, board: { level: 1, maxSessions: 1, ...options.board } });
  let n = 0;
  async function cards(count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) ids.push(await t.ready([b], { title: `Việc ${++n}`, request: `Việc ${n}` }));
    return ids;
  }
  return { ...t, b, cards };
}

it.skipIf(NO_AGENT)('AC-17-02, AC-17-07: nhận ba thẻ một lần → máy chạy lần lượt đúng thứ tự, cả ba dừng ở bước duyệt, chưa có PR; ba việc chờ duyệt thì không lấy thẻ thứ tư, duyệt một việc thì lấy tiếp', async () => {
  let most = 0;
  const { a, b, cards } = await auto({ agent: () => ((most = Math.max(most, sessions(b).filter((s) => s.state === 'running').length)), {}) });
  const ids = await cards(3);
  expect(sessions(b)).toEqual([]);
  await b.accept();
  await expect.poll(() => sessions(b).map((s) => s.state), { timeout: SLOW }).toEqual(['waiting', 'waiting', 'waiting']);
  expect([order(b.turns), most]).toEqual([['Việc 1', 'Việc 2', 'Việc 3'], 1]);
  for (const id of ids) await a.sees(id, { state: 'doing', prUrl: null, blocked: null });

  const [fourth = ''] = await cards(1);
  await b.accept();
  await untilWaiting(b, [{ reason: 'approvals_full', value: 3 }]);
  expect([(await a.card(fourth))?.card.state, sessions(b).length]).toEqual(['ready', 3]);

  expect(await b.approve(sessions(b)[0]?.id ?? '', 'approve')).toBe('succeeded');
  await a.sees(fourth, { state: 'doing' });
  await a.sees(ids[0] ?? '', { state: 'review' });
}, 2 * SLOW);

it.skipIf(NO_AGENT)('AC-17-07: hai việc lỗi liên tiếp → máy không lấy thẻ thứ ba và nói lý do, kể cả sau khi mở lại app; bấm "Nhận tiếp" thì lấy', async () => {
  const { a, b, cards } = await auto({ agent: ({ prompt }) => (prompt.includes('Việc 3') ? {} : { fail: 'hỏng' }) });
  const ids = await cards(3);
  await b.accept();
  await untilWaiting(b, [{ reason: 'failed_streak', value: 2 }]);
  b.app.restart();
  await b.app.untilConnection('online');
  await untilWaiting(b, [{ reason: 'failed_streak', value: 2 }]);
  expect(sessions(b).map((s) => s.state)).toEqual(['failed', 'failed']);

  await b.app.command('board.resume');
  await a.sees(ids[2] ?? '', { state: 'doing' });
  // Trạm cho giữ thẻ trước, session có sau.
  await expect.poll(() => sessions(b).length, { timeout: SLOW }).toBe(3);
  expect(await b.stopsAt(sessions(b)[2]?.id ?? '')).toBe('approve');
  expect(order(b.turns)).toEqual(['Việc 1', 'Việc 2', 'Việc 3']);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-07: chạm trần token trong ngày → không lấy thẻ kế tiếp và nói lý do; nâng trần thì lấy', async () => {
  const { a, b, cards } = await auto({ board: { dailyTokens: 100_000 }, agent: () => ({ tokens: 60_000 }) });
  const ids = await cards(2);
  await b.accept();
  await expect.poll(async () => (await waiting(b)).map((w) => w.reason), { timeout: SLOW }).toEqual(['daily_tokens']);
  expect((await waiting(b))[0]?.value).toBeGreaterThanOrEqual(100_000);
  expect([sessions(b).length, (await a.card(ids[1] ?? ''))?.card.state]).toEqual([1, 'ready']);
  await b.app.command('settings.update', { board: { dailyTokens: 10_000_000 } });
  await a.sees(ids[1] ?? '', { state: 'doing' });
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-08: tạm dừng nhận việc rồi mở lại app → vẫn tạm dừng, thẻ đã nhận không chạy; bấm "Nhận tiếp" thì chạy', async () => {
  const { a, b, cards } = await auto();
  await b.app.command('board.pause');
  const [id = ''] = await cards(1);
  await b.accept();
  await untilWaiting(b, [{ reason: 'paused' }]);
  b.app.restart();
  await b.app.untilConnection('online');
  await untilWaiting(b, [{ reason: 'paused' }]);
  expect([sessions(b), (await a.card(id))?.claim]).toEqual([[], null]);
  await b.app.command('board.resume');
  await a.sees(id, { state: 'doing' });
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-09, AC-17-38 một phần: "Dừng hết" → session từ thẻ đang chạy dừng trong 10 giây; session chờ duyệt và session không từ thẻ còn nguyên; máy tạm dừng', async () => {
  let open = false;
  const { a, b, cards } = await auto({ agent: ({ prompt }) => (prompt.includes('Việc 1') ? {} : { until: () => open }) });
  const [first = '', second = ''] = await cards(2);
  await b.accept();
  await a.sees(second, { state: 'doing' });
  // Trạm cho giữ thẻ trước, session có sau: chờ đủ hai session từ thẻ, không thì session "không từ thẻ" có thể được tạo trước.
  await expect.poll(() => sessions(b).length, { timeout: SLOW }).toBe(2);
  const { session: plain } = await b.app.command<{ session: { id: string } }>('session.create', { workflowId: 'implement', projectId: b.projectId, request: 'Không từ thẻ' });
  const state = (id = '') => sessions(b).find((s) => s.id === id)?.state;
  const [waits, runs] = sessions(b).map((s) => s.id);
  await expect.poll(() => [state(waits), state(runs), state(plain.id), order(b.turns).length], { timeout: SLOW }).toEqual(['waiting', 'running', 'running', 3]);
  expect((await b.app.query<BoardStatus>('board.status')).waitingSessions).toBe(1);

  const from = Date.now();
  expect(await b.app.command('board.stopAll', { confirmed: true })).toEqual({ cancelled: 1 });
  await expect.poll(() => state(runs), { timeout: 10_000 }).toBe('cancelled');
  expect(Date.now() - from).toBeLessThan(10_000);
  expect([state(waits), state(plain.id), (await b.app.query<BoardStatus>('board.status')).waitingSessions]).toEqual(['waiting', 'running', 1]);

  await cards(1);
  await b.accept();
  await untilWaiting(b, [{ reason: 'paused' }]);
  expect(sessions(b)).toHaveLength(3);
  await a.sees(first, { state: 'doing', blocked: null });
  // Để session còn lại dừng hẳn rồi mới dọn thư mục.
  open = true;
  expect(await b.stopsAt(plain.id)).toBe('approve');
}, SLOW);
