// Tạo nhiều thẻ từ danh sách nháp (F17 R45, INV-10; AC-17-56 phần engine; T-17-85).
import { type ApiFailure, type Card, type CardDraft, type DraftSource, STATION_LIMITS, type StationCommandInput, type StationReply } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { boardFail } from '@aidev/service-station-link';
import { afterEach, expect, it, vi } from 'vitest';
import { createDraftSender, type DraftPort } from '../src/index.ts';

const P = '01J0000000000000000000000P';
const CHAT: DraftSource = { kind: 'chat', sessionId: '01J0000000000000000000000S', stepRunId: '01J0000000000000000000000R', turn: 3 };
/** Lần chạy bước sau của cùng cuộc chat, và của một cuộc chat khác. */
const NEXT_RUN = '01J0000000000000000000000Q';
const OTHER_RUN = '01J0000000000000000000000X';
const FILE: DraftSource = { kind: 'file', hash: 'a'.repeat(64) };
const DAY = 86_400_000;
const closes: (() => void)[] = [];
afterEach(() => closes.splice(0).forEach((c) => c()));

type Accepted = Extract<StationReply, { ok: true }>;
const cid = (n: number): string => `01J0000000000000000000${String(n).padStart(4, '0')}`;

/** Trạm giả: nhớ kết quả theo mã lệnh, cả lời từ chối, như trạm thật. `fail(n)`: lệnh thứ n bị gì. */
function fakeStation() {
  const done = new Map<string, Accepted | Error>();
  const s = {
    cards: [] as Card[], asked: [] as string[], boards: 0,
    fail: (_nth: number): 'cut' | 'lost' | 'refuse' | undefined => undefined,
    during: (_nth: number): unknown => undefined,
    forget: () => done.clear(),
    add(title: string, over: Partial<Card> = {}): Card {
      const n = s.cards.length + 1;
      const card: Card = {
        id: cid(n), projectId: P, number: n, title, request: 'Làm', criteria: [], workflow: 'implement', size: null, mode: 'agent', assigneeId: null, state: 'backlog',
        sprintId: null, position: n, blocked: null, prUrl: null, rework: [], rev: 1, createdAt: 1, updatedAt: 1, ...over,
      };
      return s.cards.push(card), card;
    },
    async send(_name: string, { draft }: StationCommandInput<'card.create'>, id: string): Promise<Accepted> {
      const nth = s.asked.push(id);
      await s.during(nth);
      const how = s.fail(nth);
      if (how === 'cut') throw boardFail('conflict', 'station_offline');
      if (!done.has(id)) {
        if (how === 'refuse') done.set(id, boardFail('conflict', 'limit_reached'));
        else {
          const card = s.add(draft.title, draft);
          done.set(id, { ok: true, seq: 1, createdId: card.id, card });
        }
      }
      if (how === 'lost') throw boardFail('conflict', 'station_offline');
      const out = done.get(id) as Accepted | Error;
      if (out instanceof Error) throw out;
      return out;
    },
  };
  return s;
}

const draft = (title: string, over: Partial<CardDraft> = {}): CardDraft => ({ title, request: `Làm ${title}`, criteria: ['Xong'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: null, ...over });
const seven = Array.from({ length: 7 }, (_, index) => ({ index, draft: draft(`Việc ${index + 1}`) }));

type Cards = Parameters<ReturnType<typeof createDraftSender>['create']>[0]['cards'];

function setup(source: DraftSource = CHAT) {
  const env = kernelEnv();
  closes.push(() => env.close());
  env.db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (?, 'web', 'x', 1)").run(P);
  env.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{}', 1)").run();
  const [chat, other] = ['01J0000000000000000000000S', '01J0000000000000000000000T'] as const;
  for (const [seq, id] of [chat, other].entries()) {
    env.db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, 'w', 't', '{}', 'waiting_human', 1, 1)`).run(id, seq + 1, P);
  }
  for (const [id, session] of [['01J0000000000000000000000R', chat], [NEXT_RUN, chat], [OTHER_RUN, other]] as const) {
    env.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'chat', 1, 1, 'succeeded')").run(id, session);
  }
  const s = fakeStation();
  const clock = { now: 1_000 };
  const told: DraftSource[] = [];
  const port: DraftPort = {
    board: () => (s.boards++, Promise.resolve({
      stationId: P, board: { epoch: P, seq: 1, project: { id: P, key: 'WS', name: 'w', repoUrl: null }, members: [], sprints: [], cards: structuredClone(s.cards).map((card) => ({ card, claim: null })) },
    })),
    send: s.send as never, changed: (_id, from) => void told.push(from), onError: (err) => { throw err; },
  };
  const make = (): ReturnType<typeof createDraftSender> => {
    const sender = createDraftSender({ db: env.db, events: env.services.events, now: () => clock.now }, port);
    closes.unshift(sender.close);
    return sender;
  };
  const t = {
    env, s, clock, told, sender: make(), restart: (): void => (t.sender.close(), void (t.sender = make())),
    view: () => t.sender.get(P, source),
    steps: () => t.view()?.items.map((i) => i.step).join(' '),
    press: (cards: Cards = seven) => t.sender.create({ projectId: P, source, cards }),
    settled: () => vi.waitFor(() => expect(t.view()?.state).not.toBe('sending')),
    send: async (cards?: Cards) => (await t.press(cards), t.settled()),
    titles: () => s.cards.map((c) => c.title),
    events: (type: string) => env.db.prepare('SELECT session_id AS sessionId, payload_json AS payload FROM events WHERE type = ? ORDER BY id').all<{ sessionId: string | null; payload: string }>(type),
  };
  return t;
}
const reason = (p: Promise<unknown>) => p.then(() => 'đạt', (err: ApiFailure) => err.error.reason ?? err.error.code);
const TITLES = seven.map((c) => c.draft.title);

it('R45: bảy thẻ vào cuối Backlog đúng thứ tự; mã đã ghi trước lệnh đầu, event gắn với chat và không mang nội dung thẻ', async () => {
  const t = setup();
  t.s.during = (nth) => nth === 1 && expect(JSON.parse(t.events('board_drafts_sent')[0]?.payload ?? '{}')).toMatchObject({ items: { length: 7 } });
  const first = await t.press();
  expect([first.state, first.items.length]).toEqual(['sending', 7]);
  expect(await reason(t.press())).toBe('drafts_sending');
  await t.settled();
  expect(t.titles()).toEqual(TITLES);
  expect(t.view()).toEqual({ state: 'finished', items: seven.map(({ index }) => ({ index, step: 'created', cardId: cid(index + 1), number: index + 1 })) });
  const events = [...t.events('board_drafts_sent'), ...t.events('board_draft_created')];
  expect(events.map((e) => e.sessionId)).toEqual(Array(8).fill('01J0000000000000000000000S'));
  expect(JSON.stringify(events)).not.toContain('Việc');
  expect(t.told.every((from) => from === CHAT)).toBe(true);
});

it('bấm lại khi đã xong → không hỏi trạm, không tạo thêm; mở lại app vẫn thấy thẻ nào đã thành thẻ nào', async () => {
  const t = setup();
  await t.send();
  const before = t.view();
  t.restart();
  expect(t.view()).toEqual(before);
  const boards = t.s.boards;
  expect(await t.press()).toEqual(before);
  expect([t.s.boards, t.s.cards.length]).toEqual([boards, 7]);
});

it.each([['cut', 3], ['lost', 4]] as const)('AC-17-56: mạng đứt ở thẻ thứ 4 (%s) → 3/7, tắt mở app rồi "Tạo tiếp" → đúng 7 thẻ, đúng thứ tự, không hỏi nhầm là trùng', async (how, made) => {
  const t = setup();
  t.s.fail = (nth) => (nth === 4 ? how : undefined);
  await t.send();
  expect([t.view()?.state, t.view()?.reason, t.steps()]).toEqual(['stopped', 'station_offline', 'created created created sent waiting waiting waiting']);
  expect(t.s.cards).toHaveLength(made);
  t.restart();
  expect([t.view()?.state, t.steps()]).toEqual(['stopped', 'created created created sent waiting waiting waiting']);
  await t.send();
  expect([t.view()?.state, t.titles()]).toEqual(['finished', TITLES]);
  expect(t.s.asked[4]).toBe(t.s.asked[3]);
});

it('tắt app lúc một lệnh đang chờ trả lời → mở lại thì đang dừng, "Tạo tiếp" không tạo hai lần', async () => {
  const t = setup();
  t.s.during = (nth) => nth === 2 && t.restart();
  await t.press();
  await vi.waitFor(() => expect(t.s.cards).toHaveLength(2));
  t.s.during = () => undefined;
  expect([t.view()?.state, t.steps()]).toEqual(['stopped', 'created sent waiting waiting waiting waiting waiting']);
  await t.send();
  expect(t.titles()).toEqual(TITLES);
});

it('trạm từ chối một thẻ → dừng ngay, các thẻ sau không gửi; hết lý do thì cùng nội dung vẫn tạo được dù trạm nhớ lời từ chối', async () => {
  const t = setup();
  t.s.fail = (nth) => (nth === 3 ? 'refuse' : undefined);
  await t.send();
  expect([t.view()?.reason, t.steps(), t.s.asked.length]).toEqual(['limit_reached', 'created created waiting waiting waiting waiting waiting', 3]);
  await t.send();
  expect([t.view()?.state, t.titles()]).toEqual(['finished', TITLES]);
});

it('trạm từ chối, mở lại app (không còn nhớ là đã bị từ chối) → bấm hai lần thì tạo được', async () => {
  const t = setup();
  t.s.fail = (nth) => (nth === 3 ? 'refuse' : undefined);
  await t.send();
  t.restart();
  await t.send();
  expect(t.view()).toMatchObject({ state: 'stopped', reason: 'limit_reached' });
  await t.send();
  expect(t.titles()).toEqual(TITLES);
});

it('R45: không đủ chỗ → báo trước, không tạo thẻ nào, không ghi gì; thẻ gửi dở không tính là thẻ mới', async () => {
  const t = setup();
  for (let n = 0; n < STATION_LIMITS.cards - 6; n++) t.s.add(`Cũ ${n}`);
  expect(await reason(t.press())).toBe('limit_reached');
  expect([t.s.asked, t.events('board_drafts_sent'), t.view()]).toEqual([[], [], null]);
  t.s.fail = (nth) => (nth === 6 ? 'lost' : undefined);
  await t.send(seven.slice(0, 6));
  expect(t.s.cards).toHaveLength(STATION_LIMITS.cards);
  await t.send(seven.slice(0, 6));
  expect(t.view()?.state).toBe('finished');
});

it('trùng tiêu đề với thẻ trên bảng → tạo các thẻ đứng trước rồi dừng và hỏi; đồng ý thì đi nốt', async () => {
  const t = setup();
  const old = t.s.add('  việc 3! ', { state: 'done' });
  t.s.add('Việc 5', { state: 'cancelled' });
  await t.send();
  expect(t.view()).toMatchObject({ state: 'stopped', reason: 'draft_same_title' });
  expect(t.view()?.items[2]).toEqual({ index: 2, step: 'waiting', same: [old.id] });
  t.restart();
  expect(t.steps()).toBe('created created');
  await t.send(seven.map((c) => ({ ...c, allowSameTitle: c.index === 2 })));
  expect([t.view()?.state, t.titles().slice(2)]).toEqual(['finished', TITLES]);
});

it('thẻ đầu tiên đã trùng → dừng ngay, trạm không nhận lệnh nào, chưa ghi mã nào', async () => {
  const t = setup();
  t.s.add('Việc 1');
  expect(await t.press()).toMatchObject({ state: 'stopped', reason: 'draft_same_title', items: [{ index: 0, same: [cid(1)] }, {}, {}, {}, {}, {}, {}] });
  expect([t.s.asked, t.events('board_drafts_sent')]).toEqual([[], []]);
});

it('hai thẻ nháp cùng tiêu đề trong một danh sách → thẻ sau cũng phải hỏi, chỉ đúng thẻ vừa tạo', async () => {
  const t = setup();
  await t.send([{ index: 0, draft: draft('Xuất CSV') }, { index: 1, draft: draft('Khác') }, { index: 2, draft: draft('xuất ＣＳＶ') }]);
  expect(t.view()?.items[2]).toEqual({ index: 2, step: 'waiting', same: [cid(1)] });
});

it('thẻ gửi dở mà nội dung nay đã khác → không gửi lại được mã cũ nên so tiêu đề, kể cả khi đã chọn "vẫn tạo" từ trước', async () => {
  const t = setup();
  t.s.fail = (nth) => (nth === 1 ? 'lost' : undefined);
  await t.send(seven.slice(0, 1));
  t.restart();
  const edited = [{ index: 0, draft: draft('Việc 1', { request: 'Đã sửa' }), allowSameTitle: true }];
  await t.send(edited);
  expect(t.view()).toMatchObject({ state: 'stopped', reason: 'draft_same_title', items: [{ step: 'waiting', same: [cid(1)] }] });
  expect(t.s.cards).toHaveLength(1);
  await t.send(edited);
  expect([t.view()?.state, t.s.cards.length]).toEqual(['finished', 2]);
});

it.each([['máy vừa nối lại trạm', 'joined'], ['quá 29 ngày', 'old']])('%s nên trạm không nhận ra mã cũ → so tiêu đề thay vì gửi lại', async (_name, how) => {
  const t = setup();
  t.s.fail = (nth) => (nth === 1 ? 'lost' : undefined);
  await t.send(seven.slice(0, 1));
  t.s.forget();
  t.restart();
  if (how === 'old') t.clock.now = Date.now() + 30 * DAY;
  else t.env.services.events.transact((emit) => emit({ type: 'board_station_changed', actor: 'user', payload: { change: 'joined' } }));
  await t.send(seven.slice(0, 1));
  expect([t.view()?.reason, t.s.cards.length]).toEqual(['draft_same_title', 1]);
});

it('nguồn là file: event không gắn session; đưa lại đúng file đó sau khi mở lại app → không tạo thêm thẻ nào', async () => {
  const t = setup(FILE);
  await t.send();
  expect(t.events('board_draft_created').map((e) => e.sessionId)).toEqual(Array(7).fill(null));
  t.restart();
  await t.send();
  expect(t.s.cards).toHaveLength(7);
  expect(t.sender.get(P, CHAT)).toBeNull();
});

it('lần chạy bước không thuộc cuộc chat này → từ chối, chưa hỏi trạm', async () => {
  const t = setup();
  for (const stepRunId of [OTHER_RUN, P]) {
    expect(await reason(t.sender.create({ projectId: P, source: { ...CHAT, stepRunId }, cards: seven }))).toBe('not_found');
  }
  expect([t.s.boards, t.events('board_drafts_sent')]).toEqual([0, []]);
});

it('chat không thuộc project này → từ chối; chuỗi giống khoá được che trước khi băm và gửi', async () => {
  const t = setup();
  expect(await reason(t.sender.create({ projectId: P, source: { ...CHAT, sessionId: P }, cards: seven }))).toBe('not_found');
  const secret = `gh${'p_'}${'a1B2'.repeat(9)}`;
  await t.send([{ index: 0, draft: draft(`Đổi ${secret}`) }]);
  expect(JSON.stringify(t.s.cards)).not.toContain(secret);
  expect(t.view()?.state).toBe('finished');
});

it('chat chạy lại bằng một lần chạy bước mới thì `turn` đếm lại từ 1 → khối thẻ mới không nhận "Đã tạo" của khối cũ', async () => {
  const t = setup();
  await t.send();
  const again: DraftSource = { ...CHAT, stepRunId: NEXT_RUN };
  expect(t.sender.get(P, again)).toBeNull();
  await t.sender.create({ projectId: P, source: again, cards: [{ index: 0, draft: draft('Việc mới') }] });
  await vi.waitFor(() => expect(t.sender.get(P, again)?.state).toBe('finished'));
  expect([t.titles().at(-1), new Set(t.s.asked).size]).toEqual(['Việc mới', 8]);
});
