// Đưa kế hoạch sang "Sẵn sàng" và đưa tiếp (F17 R40, R41; AC-17-48 tới AC-17-52 phần engine; T-17-78).
import { type ApiFailure, ApiFailure as Failure, apiError, type BoardSnapshot, type Card, type PlanItem, type PlanSend, type StationCommandInput, type StationReply } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { boardFail } from '@aidev/service-station-link';
import { afterEach, expect, it, vi } from 'vitest';
import { createPlanSender, createPlanStore, type SendPort } from '../src/index.ts';

const P = '01J0000000000000000000000P';
const [AN, BINH] = ['01J0000000000000000000000A', '01J0000000000000000000000B'];
const cid = (n: number): string => `01J00000000000000000000C0${n}`;
const sid = (n: number): string => `01J00000000000000000000S0${n}`;
const sprint = { name: 'Sprint 3', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15' };
const NEW = { sprint: 'new', close: null } as const;
const closes: (() => void)[] = [];
afterEach(() => closes.splice(0).forEach((c) => c()));

/** Trạm giả đúng luật cần ở đây: nhớ kết quả theo mã lệnh, so `expectedRev`, thẻ mới xếp cuối cột. `fail(n)`: lệnh thứ n bị gì. */
function fakeStation(count: number) {
  const cards = new Map(Array.from({ length: count }, (_, i): [string, Card] => [cid(i + 1), {
    id: cid(i + 1), projectId: P, number: i + 1, title: `Việc ${i + 1}`, request: 'Làm', criteria: ['Xong'], workflow: 'implement', size: null, mode: 'agent', assigneeId: null,
    state: 'backlog', sprintId: null, position: i, blocked: null, prUrl: null, rework: [], rev: 1, createdAt: 1, updatedAt: 1,
  }]));
  const done = new Map<string, Extract<StationReply, { ok: true }> | Error>();
  const s = {
    cards, sprints: [] as BoardSnapshot['sprints'], history: [] as string[], ready: [] as string[], asked: [] as string[],
    fail: (_nth: number): 'cut' | 'lost' | undefined => undefined,
    during: (_nth: number): unknown => undefined,
    /** Lệnh thứ n: trạm đã làm, nhưng trả lời thiếu thẻ hoặc mã sprint. */
    bare: (_nth: number): boolean => false,
    edit: (n: number, over: Partial<Card> = {}) => cards.set(cid(n), { ...(cards.get(cid(n)) as Card), ...over, rev: (cards.get(cid(n))?.rev ?? 0) + 1 }),
    open: () => (s.sprints.push({ ...sprint, id: sid(s.sprints.length + 1), projectId: P, state: 'open' }), sid(s.sprints.length)),
    apply(name: string, input: never): Extract<StationReply, { ok: true }> {
      if (name === 'sprint.open' || name === 'sprint.close') {
        const now = s.sprints.find((x) => x.state === 'open');
        if (name === 'sprint.open' && now) throw boardFail('conflict', 'sprint_already_open');
        if (now) now.state = 'closed';
        return (s.history.push(name), { ok: true, seq: 1, createdId: s.open() });
      }
      const { cardId, expectedRev, draft } = input as StationCommandInput<'card.update'>;
      const card = cards.get(cardId) as Card;
      if (card.rev !== expectedRev) throw boardFail('conflict', 'card_changed');
      const next = { ...card, ...(name === 'card.move' ? { state: 'ready' as const } : draft), rev: card.rev + 1 };
      cards.set(cardId, next);
      s.history.push(`${name} ${card.number}`);
      if (name === 'card.move') s.ready.push(cardId);
      return { ok: true, seq: 1, card: next };
    },
    async send(name: string, input: never, id: string) {
      const nth = s.asked.push(id);
      await s.during(nth);
      if (s.fail(nth) === 'cut') throw boardFail('conflict', 'station_offline');
      if (!done.has(id)) {
        try {
          done.set(id, s.apply(name, input));
        } catch (err) {
          done.set(id, err as Error);
        }
      }
      if (s.fail(nth) === 'lost') throw boardFail('conflict', 'station_offline');
      const out = done.get(id) as Extract<StationReply, { ok: true }> | Error;
      if (out instanceof Error) throw out;
      return s.bare(nth) ? { ok: true as const, seq: 1 } : out;
    },
  };
  return s;
}

function setup(count = 9) {
  const env = kernelEnv();
  closes.push(() => env.close());
  env.db.exec('CREATE TABLE board_plan (project_id TEXT PRIMARY KEY, rev INTEGER NOT NULL, plan_json TEXT, send_json TEXT, updated_at INTEGER NOT NULL, member_id TEXT)');
  const s = fakeStation(count);
  const store = createPlanStore({ db: env.db, now: () => 7, member: () => AN });
  const told: string[] = [];
  const port: SendPort = {
    board: () => Promise.resolve({
      stationId: P, board: { epoch: P, seq: 1, project: { id: P, key: 'WS', name: 'w', repoUrl: null }, members: [AN, BINH].map((id) => ({ id, name: id, devices: [] })), sprints: structuredClone(s.sprints), cards: structuredClone([...s.cards.values()]).map((card) => ({ card, claim: null })) },
    }),
    send: s.send as never, changed: (id) => void told.push(id), onError: (err) => { throw err; },
  };
  const make = (): ReturnType<typeof createPlanSender> => {
    const sender = createPlanSender({ db: env.db }, store, port);
    closes.unshift(sender.close);
    return sender;
  };
  const t = {
    env, s, store, told, sender: make(), restart: (): void => (t.sender.close(), void (t.sender = make())),
    view: (): PlanSend | null => store.get(P)?.send ?? null,
    rev: () => store.get(P)?.rev ?? 0,
    steps: () => t.view()?.items.map((i) => i.step),
    save: (items: PlanItem[], over = {}) => store.save(P, t.rev(), { sprint: { ...sprint, ...over }, items }),
    settled: () => vi.waitFor(() => expect(t.view()?.state).not.toBe('sending')),
    send: async (into: Parameters<ReturnType<typeof createPlanSender>['send']>[2] = NEW) => (await t.sender.send(P, t.rev(), into), t.settled()),
    resume: async () => (await t.sender.resume(P, t.rev()), t.settled()),
  };
  t.save(Array.from({ length: count }, (_, i) => item(count - i)));
  return t;
}
const item = (n: number, over: Partial<PlanItem> = {}): PlanItem => ({ cardId: cid(n), rev: 1, assigneeId: n % 2 ? AN : BINH, size: 'S', ...over });
const reason = (p: Promise<unknown>) => p.then(() => 'đạt', (err: ApiFailure) => err.error.reason);
/** Không lệnh nào được trạm làm hai lần. */
const once = (s: ReturnType<typeof fakeStation>) => expect(new Set(s.history).size).toBe(s.history.length);

it('AC-17-49: chưa có sprint mở, đưa 9 thẻ → một sprint, 9 thẻ đúng thứ tự, người và cỡ; mã và nội dung đã lưu trước lệnh đầu', async () => {
  const t = setup();
  t.s.during = (nth) => {
    if (nth !== 1) return;
    const { steps } = JSON.parse((t.env.db.prepare('SELECT send_json AS j FROM board_plan').get() as { j: string }).j) as { steps: { id: string; command: { name: string } }[] };
    expect([steps.length, new Set(steps.map((x) => x.id)).size, steps[0]?.command.name]).toEqual([19, 19, 'sprint.open']);
  };
  const first = await t.sender.send(P, 1, NEW);
  expect([first.send?.state, first.send?.sprintId]).toEqual(['sending', null]);
  expect(await reason(t.sender.send(P, first.rev, NEW))).toBe('plan_sending');
  await t.settled();
  expect([t.s.sprints.length, t.s.ready]).toEqual([1, [9, 8, 7, 6, 5, 4, 3, 2, 1].map(cid)]);
  expect([...t.s.cards.values()].map((c) => [c.assigneeId, c.size])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n % 2 ? AN : BINH, 'S']));
  expect([t.view(), t.store.get(P)?.plan.items]).toMatchObject([{ state: 'finished', sprintId: sid(1), items: Array.from({ length: 9 }, () => ({ step: 'ready', before: { assigneeId: null, size: null } })) }, []]);
  expect(t.told.length).toBeGreaterThanOrEqual(19);
  once(t.s);
});

it('thẻ đã đúng người và cỡ → chỉ có lệnh chuyển', async () => {
  const t = setup(1);
  t.s.cards.set(cid(1), { ...(t.s.cards.get(cid(1)) as Card), assigneeId: AN, size: 'S' });
  await t.send();
  expect(t.s.history).toEqual(['sprint.open', 'card.move 1']);
});

it.each<[string, (t: ReturnType<typeof setup>) => unknown]>([
  ['thiếu người', (t) => t.save([item(1, { assigneeId: null }), item(2)])],
  ['cỡ L', (t) => t.save([item(1, { size: 'L' }), item(2)])],
  ['thiếu điều kiện xong', (t) => t.s.cards.set(cid(2), { ...(t.s.cards.get(cid(2)) as Card), criteria: [] })],
  ['người không có trong nhóm', (t) => t.save([item(1, { assigneeId: P })])],
  ['thẻ vừa đổi', (t) => t.s.edit(2)],
  ['thẻ đã rời Backlog', (t) => t.s.cards.set(cid(2), { ...(t.s.cards.get(cid(2)) as Card), state: 'cancelled' })],
  ['không có thẻ nào', (t) => t.save([])],
  ['sprint không tên', (t) => t.save([item(1)], { name: ' ' })],
  ['ngày kết thúc trước ngày bắt đầu', (t) => t.save([item(1)], { endsOn: '2027-01-01' })],
])('AC-17-48: %s → plan_not_ready, trạm không nhận gì', async (_name, change) => {
  const t = setup(2);
  change(t);
  expect(await reason(t.sender.send(P, t.rev(), NEW))).toBe('plan_not_ready');
  expect([t.s.asked, t.view()]).toEqual([[], null]);
});

it('AC-17-50: đóng rồi mở trong một lệnh; thêm vào sprint đang mở thì không đóng, không mở; sprint đang mở là cái khác → không gửi', async () => {
  const [a, b] = [setup(2), setup(2)];
  const open = [a.s.open(), b.s.open()];
  expect(await reason(a.sender.send(P, 1, NEW))).toBe('sprint_already_open');
  expect(await reason(a.sender.send(P, 1, { sprint: 'open', sprintId: sid(7) }))).toBe('sprint_already_open');
  expect(a.s.asked).toEqual([]);
  await a.send({ sprint: 'new', close: { sprintId: open[0] ?? '', toBacklog: [], toNext: [] } });
  expect([a.s.history[0], a.view()?.sprintId, a.s.sprints.map((x) => x.state)]).toEqual(['sprint.close', sid(2), ['closed', 'open']]);
  await b.send({ sprint: 'open', sprintId: open[1] ?? '' });
  expect([b.s.sprints.length, b.s.ready.length, b.view()?.sprintId]).toEqual([1, 2, sid(1)]);
});

// Lệnh 1 mở sprint; thẻ thứ k: lệnh 2k ghi người và cỡ, lệnh 2k+1 chuyển.
it.each([1, 2, 3, 11, 12, 13].flatMap((nth) => (['cut', 'lost'] as const).map((how) => [nth, how] as const)))(
  'AC-17-51: đứt ở lệnh %i (%s), tắt mở app rồi "Đưa tiếp" → đủ 9 thẻ, một sprint, không làm hai lần, không thẻ nào bị coi là vừa đổi', async (nth, how) => {
    const t = setup();
    t.s.fail = (n) => (n === nth ? how : undefined);
    await t.send();
    expect(t.view()).toMatchObject({ state: 'stopped', reason: 'station_offline', sprintId: nth === 1 ? null : sid(1) });
    expect(t.steps()?.filter((x) => x === 'ready')).toHaveLength(Math.max(0, Math.floor(nth / 2) - 1));
    if (nth > 1 && nth % 2 === 1) expect(t.steps()).toContain('assigned');
    t.restart();
    expect(t.s.asked).toHaveLength(nth);
    await t.resume();
    // Lệnh dở được gửi lại bằng đúng mã cũ.
    expect(t.s.asked[nth]).toBe(t.s.asked[nth - 1]);
    expect([t.view()?.state, t.s.sprints.length, t.s.ready]).toEqual(['finished', 1, [9, 8, 7, 6, 5, 4, 3, 2, 1].map(cid)]);
    expect([t.steps()?.filter((x) => x === 'ready').length, t.s.history.length]).toEqual([9, 19]);
    once(t.s);
  },
);

it('R41: số bản mới có trong kế hoạch ngay sau lệnh đầu của thẻ, trước lệnh chuyển', async () => {
  const t = setup(1);
  t.s.during = (nth) => nth === 3 && expect([t.store.get(P)?.plan.items[0]?.rev, t.steps()]).toEqual([2, ['assigned']]);
  await t.send();
  expect(t.view()?.state).toBe('finished');
});

it.each(['cut', 'lost'] as const)('AC-17-51: đứt giữa hai lệnh (%s), người khác sửa thẻ trong lúc dừng → thẻ đó không đi, còn trong kế hoạch; thẻ khác vẫn đi', async (how) => {
  const t = setup(3);
  t.s.fail = (n) => (n === 3 ? how : undefined);
  if (how === 'lost') t.s.fail = (n) => (n === 2 ? 'lost' : undefined);
  await t.send();
  t.s.edit(3, { title: 'Đã sửa' });
  await t.resume();
  expect([t.s.ready, t.store.get(P)?.plan.items.map((i) => i.cardId)]).toEqual([[cid(2), cid(1)], [cid(3)]]);
  expect(t.view()).toMatchObject({ state: 'finished', items: [{ cardId: cid(3), step: 'refused', reason: 'card_changed', before: { assigneeId: null } }, {}, {}] });
  expect(t.store.get(P)?.plan.items[0]?.rev).not.toBe(t.s.cards.get(cid(3))?.rev);
});

it('app tắt trong lúc gửi → mở lại thành "đang dừng", không tự gửi; câu trả lời về muộn không ghi gì', async () => {
  const t = setup(2);
  let answer = (): void => undefined;
  t.s.during = (nth) => (nth === 2 ? new Promise<void>((done) => (answer = done)) : undefined);
  await t.sender.send(P, 1, NEW);
  await vi.waitFor(() => expect(t.s.asked).toHaveLength(2));
  t.sender.close();
  answer();
  await new Promise((later) => setTimeout(later, 5));
  expect(t.view()?.state).toBe('sending');
  t.restart();
  expect([t.view()?.state, t.steps(), t.s.asked.length]).toEqual(['stopped', ['waiting', 'waiting'], 2]);
  await t.resume();
  expect([t.view()?.state, t.s.ready.length]).toEqual(['finished', 2]);
  once(t.s);
});

it.each([[1, ['sprint.open']], [2, ['sprint.open', 'card.update 3']]])('R37: bỏ ghép hoặc gỡ project trong lúc gửi lệnh %i → vòng gửi dừng, không ghi lại dòng đã xoá', async (at, history) => {
  const t = setup(3);
  t.s.during = (nth) => nth === at && t.store.forget(P);
  await t.sender.send(P, 1, NEW);
  await new Promise((later) => setTimeout(later, 20));
  expect([t.s.history, t.store.get(P)]).toEqual([history, null]);
});

it('AC-17-52: trạm từ chối thẻ thứ 3 → 8 thẻ kia vẫn đi; xác nhận bản mới rồi đưa vào sprint đang mở thì đi được', async () => {
  const t = setup();
  t.s.during = (nth) => nth === 6 && t.s.edit(7);
  await t.send();
  expect([t.s.ready.length, t.view()?.state, t.view()?.items[2]]).toMatchObject([8, 'finished', { cardId: cid(7), step: 'refused', reason: 'card_changed' }]);
  expect(await reason(t.sender.resume(P, t.rev()))).toBe('plan_changed');
  t.save([item(7, { rev: 2 })]);
  await t.send({ sprint: 'open', sprintId: sid(1) });
  expect([t.s.ready.at(-1), t.s.sprints.length]).toEqual([cid(7), 1]);
});

it('R41: sửa kế hoạch trong lúc dừng → thẻ còn nguyên giữ mã cũ, thẻ đã sửa có mã mới, thẻ bỏ ra không đi, thẻ thêm vào được đi', async () => {
  const t = setup(4);
  t.save([item(1), item(2), item(3)]);
  t.s.fail = (n) => (n === 3 ? 'cut' : undefined);
  await t.send();
  const ids = () => (JSON.parse((t.env.db.prepare('SELECT send_json AS j FROM board_plan').get() as { j: string }).j) as { steps: { id: string; item: string }[] }).steps;
  const old = ids();
  t.save([item(1, { rev: 2 }), item(2, { size: 'M' }), item(4)]);
  t.s.during = (nth) => nth === 4 && expect(old.map((o) => ids().some((x) => x.id === o.id))).toEqual([true, false, false, false, false]);
  await t.resume();
  expect([t.s.ready, t.s.cards.get(cid(2))?.size, t.s.cards.get(cid(3))?.rev]).toEqual([[cid(1), cid(2), cid(4)], 'M', 1]);
});

it('thẻ đã có người mới mà chưa sang "Sẵn sàng" → vẫn nhớ người và cỡ cũ sau khi người lập sửa rồi đưa tiếp', async () => {
  const t = setup(1);
  t.s.fail = (n) => (n >= 3 ? 'cut' : undefined);
  await t.send();
  t.save([item(1, { rev: 2, size: 'M' })]);
  await t.resume();
  expect(t.view()?.items).toMatchObject([{ step: 'waiting', before: { assigneeId: null, size: null } }]);
});

it('không mở được sprint → dừng, chưa thẻ nào đi; lúc đưa tiếp mà sprint đang mở là cái khác thì vẫn dừng', async () => {
  const t = setup(2);
  t.s.during = (nth) => nth === 1 && t.s.open();
  await t.send();
  expect([t.view(), t.s.asked.length]).toMatchObject([{ state: 'stopped', reason: 'sprint_already_open', sprintId: null }, 1]);
  expect(await reason(t.sender.resume(P, t.rev()))).toBe('sprint_already_open');
  t.s.sprints.length = 0;
  await t.resume();
  expect([t.view()?.state, t.s.ready.length]).toEqual(['finished', 2]);
});

it('đã đưa một phần, sprint đó bị đóng và sprint khác được mở → "Đưa tiếp" không đưa thẻ vào sprint khác', async () => {
  const t = setup(2);
  t.s.fail = (n) => (n === 4 ? 'cut' : undefined);
  await t.send();
  t.s.apply('sprint.close', {} as never);
  expect(await reason(t.sender.resume(P, t.rev()))).toBe('sprint_already_open');
  expect([t.view(), t.s.asked.length]).toMatchObject([{ state: 'stopped', reason: 'sprint_already_open' }, 4]);
});

it('INV-23: nội dung lưu và gửi đã che secret', async () => {
  const t = setup(1);
  const secret = `ghp_${'a1B2'.repeat(9)}`;
  t.s.cards.set(cid(1), { ...(t.s.cards.get(cid(1)) as Card), request: `Dùng ${secret}` });
  t.s.fail = () => 'cut';
  await t.send();
  expect(JSON.stringify(t.env.db.prepare('SELECT send_json FROM board_plan').all())).not.toContain(secret);
});

it('lỗi lạ của trạm → dừng với lý do "other"', async () => {
  const t = setup(1);
  t.s.during = () => Promise.reject(new Failure(apiError('internal', 'x', { reason: 'station_reply' })));
  await t.send();
  expect(t.view()).toMatchObject({ state: 'stopped', reason: 'other' });
});

it.each([[1, 'sprint.open', null, 'waiting'], [2, 'card.update', sid(1), 'waiting']] as const)('R41: trạm trả lời thiếu ở lệnh %i (%s) → coi như chưa biết kết quả: dừng, gửi lại đúng mã cũ, không thẻ nào vào sprint không có mã', async (at, _name, sprintId, step) => {
  const t = setup(1);
  t.s.bare = (nth) => nth === at;
  await t.send();
  expect(t.view()).toMatchObject({ state: 'stopped', reason: 'other', sprintId, items: [{ step }] });
  await t.resume();
  expect(t.s.asked[at]).toBe(t.s.asked[at - 1]);
  expect(t.view()).toMatchObject({ state: 'finished', sprintId: sid(1), items: [{ step: 'ready' }] });
  once(t.s);
});

it('R41: thẻ đã bị từ chối từ lần trước, không còn lệnh chờ → "Đưa tiếp" vẫn đưa các thẻ khác, thẻ đó ở lại kèm lý do', async () => {
  const t = setup(3);
  t.s.during = (nth) => nth === 2 && t.s.edit(3);
  t.s.fail = (nth) => (nth === 3 ? 'cut' : undefined);
  await t.send();
  expect([t.view()?.state, t.steps()]).toEqual(['stopped', ['refused', 'waiting', 'waiting']]);
  await t.resume();
  expect([t.s.ready, t.store.get(P)?.plan.items.map((i) => i.cardId)]).toEqual([[cid(2), cid(1)], [cid(3)]]);
  expect(t.view()?.items.find((i) => i.cardId === cid(3))).toMatchObject({ step: 'refused', reason: 'card_changed' });
});
