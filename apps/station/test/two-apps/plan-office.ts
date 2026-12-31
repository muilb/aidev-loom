// Hai người lập sprint trên một trạm thật (F17 R36–R41; T-17-81): chín thẻ ở Backlog, kế hoạch của từng app, và mạng của An cắt được ở đúng một lệnh.
import type { Socket } from 'node:net';
import type { ApiInput, ApiOutput, BoardPlan, CardDraft, PlanItem, SprintPlan } from '@aidev/contracts';
import { listDevices } from '@aidev/station-board';
import { expect } from 'vitest';
import { type App, type Station, stationProject, twoApps } from './office.ts';

export const NEW = { sprint: 'new', close: null } as const;
export const SPRINT: SprintPlan['sprint'] = { name: 'Sprint 1', goal: 'Đăng nhập', startsOn: '2027-01-04', endsOn: '2027-01-15' };
type Into = ApiInput<'board.plan.send'>['into'];

function seat(app: App, shared: string) {
  const projectId = app.addProject('web', null, shared);
  const run = <T>(name: string, input: object = {}) => app.command<T>(`board.${name}`, { projectId, ...input });
  const board = async () => {
    const { board: now } = await app.query<ApiOutput<'board.get'>>('board.get', { projectId });
    if (!now) throw new Error('chưa có bảng');
    return now;
  };
  const card = async (id: string) => {
    const found = (await board()).cards.find((c) => c.card.id === id);
    if (!found) throw new Error('không có thẻ');
    return found.card;
  };
  const plan = async () => (await app.query<{ current: BoardPlan | null }>('board.plan.get', { projectId })).current;
  const rev = async () => (await plan())?.rev ?? 0;
  return {
    app, projectId, run, board, card, plan, rev,
    refused: (name: string, input: object = {}) => app.refused('command', `board.${name}`, { projectId, ...input }),
    save: async (items: readonly PlanItem[], over: Partial<SprintPlan['sprint']> = {}) => run<BoardPlan>('plan.save', { planRev: await rev(), plan: { sprint: { ...SPRINT, ...over }, items } }),
    /** Bấm "Đưa … thẻ", không chờ xong. */
    press: async (into: Into = NEW) => run<BoardPlan>('plan.send', { planRev: await rev(), confirmed: true, into }),
    resume: async () => run<BoardPlan>('plan.resume', { planRev: await rev(), confirmed: true }),
    async settled(state: 'stopped' | 'finished') {
      await expect.poll(async () => (await plan())?.send?.state, { timeout: 20_000 }).toBe(state);
      return (await plan())?.send as NonNullable<BoardPlan['send']>;
    },
    history: async (cardId: string) => (await app.query<ApiOutput<'board.card'>>('board.card', { projectId, cardId })).log?.history.map((h) => h.action) ?? [],
    sees: (id: string, expected: object) => expect.poll(() => card(id), { timeout: 10_000 }).toMatchObject(expected),
  };
}
export type Seat = ReturnType<typeof seat>;

/** Mạng giữa An và trạm. `commands`: các lệnh của An đã ra khỏi máy, kể cả lệnh bị cắt. */
function network(station: Station, an: App) {
  const open = new Set<Socket>();
  const net = {
    commands: 0,
    down: false,
    /** Chạy khi lệnh thứ n của An tới trạm, trước khi trạm làm. */
    before: (_nth: number): unknown => undefined,
    /** `cut`: lệnh thứ n không tới trạm. `lost`: trạm làm xong lệnh thứ n nhưng câu trả lời mất. Từ đó mạng đứt hẳn tới khi `heal`. */
    breakAt: null as { nth: number; how: 'cut' | 'lost' } | null,
    heal: () => void ((net.down = false), (net.breakAt = null)),
    drop(): void {
      net.down = true;
      for (const s of open) s.destroy();
    },
  };
  station.gate.pass = async ({ req, res }, next) => {
    if (!req.headers.authorization?.includes(an.key() ?? '-')) return next();
    open.add(req.socket);
    req.socket.once('close', () => open.delete(req.socket));
    if (net.down) return void req.socket.destroy();
    if (req.method !== 'POST') return next();
    const nth = ++net.commands;
    await net.before(nth);
    // Trạm vừa tắt: như thật, yêu cầu này không ai đọc nữa.
    if (!station.running()) return;
    if (net.breakAt?.nth !== nth) return next();
    if (net.breakAt.how === 'cut') return net.drop();
    res.end = () => (net.drop(), res);
    return next();
  };
  return net;
}

/** `count` thẻ đủ mục ở Backlog, chưa có người, cỡ S. Kế hoạch: giao hết cho Bình, cỡ M, thứ tự ngược với lúc tạo. */
export async function planOffice(count = 9) {
  const { station, an, binh } = await twoApps();
  const shared = stationProject(station, 'WEB', null);
  const [a, b] = [seat(an, shared), seat(binh, shared)];
  await Promise.all([a.board(), b.board()]);
  const memberId = (name: string) => listDevices(station.db()).find((d) => d.memberName === name)?.memberId ?? '';
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    const draft: CardDraft = { title: `Thẻ ${n}`, request: 'Làm', criteria: ['Xong'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: null };
    ids.push((await a.run<{ id: string }>('card.save', { draft })).id);
  }
  for (const who of [a, b]) await expect.poll(async () => (await who.board()).cards.length, { timeout: 10_000 }).toBe(count);
  const items = ids.toReversed().map((cardId): PlanItem => ({ cardId, rev: 1, assigneeId: memberId('Bình'), size: 'M' }));
  /** Số lệnh khác mã mà trạm đã nhận, từ mọi máy. */
  const applied = () => station.db().prepare('SELECT count(*) AS n FROM applied_commands').get<{ n: number }>()?.n ?? 0;
  return { station, a, b, applied, ids, items, an: memberId('An'), binh: memberId('Bình'), net: network(station, an) };
}
export type PlanOffice = Awaited<ReturnType<typeof planOffice>>;

/** Mọi thẻ của kế hoạch đã đi đúng một lần: đúng thứ tự, người, cỡ và sprint, lịch sử không có dòng lặp; hai app thấy như nhau. */
export async function allGone({ station, a, b, items, binh }: PlanOffice, sprints = 1): Promise<void> {
  await expect.poll(async () => (await b.board()).cards.filter((c) => c.card.state === 'ready').length, { timeout: 10_000 }).toBe(items.length);
  // Thứ tự trong mảng tuỳ app tải cả bảng hay áp từng thay đổi; thứ tự thật là `position`.
  const same = async (who: Seat) => ((now) => ({ ...now, cards: now.cards.toSorted((x, y) => x.card.number - y.card.number) }))(await who.board());
  await expect.poll(() => same(a), { timeout: 10_000 }).toEqual(await same(b));
  const board = await b.board();
  const open = board.sprints.filter((s) => s.state === 'open');
  expect([board.sprints.length, open.length]).toEqual([sprints, 1]);
  const ready = board.cards.map((c) => c.card).sort((x, y) => x.position - y.position);
  expect(ready.map((c) => c.id)).toEqual(items.map((i) => i.cardId));
  for (const c of ready) expect(c).toMatchObject({ assigneeId: binh, size: 'M', sprintId: open[0]?.id, rev: 3 });
  for (const { cardId } of items) expect((await b.history(cardId)).toSorted()).toEqual(['card.create', 'card.move', 'card.update']);
  expect((await a.plan())?.plan.items).toEqual([]);
  expect([...station.errors, ...a.app.errors, ...b.app.errors]).toEqual([]);
}
