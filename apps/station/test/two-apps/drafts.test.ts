// AC-17-56 phần engine (F17 R45; T-17-85): tạo bảy thẻ từ danh sách nháp, mạng đứt giữa chừng, tắt mở app rồi "Tạo tiếp". App thật, trạm thật.
import type { ApiOutput, DraftSend } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { planOffice, type PlanOffice } from './plan-office.ts';

const source = { kind: 'file', hash: 'b'.repeat(64) } as const;
const TITLES = Array.from({ length: 7 }, (_, i) => `Nháp ${i + 1}`);
const cards = TITLES.map((title, index) => ({
  index, draft: { title, request: 'Làm', criteria: ['Xong'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: null },
}));

function drafts({ a }: PlanOffice) {
  const get = async () => (await a.app.query<ApiOutput<'board.drafts.get'>>('board.drafts.get', { projectId: a.projectId, source })).send;
  return {
    get,
    press: () => a.run<DraftSend>('drafts.create', { source, confirmed: true, cards }),
    settled: async (state: DraftSend['state']) => (await expect.poll(async () => (await get())?.state, { timeout: 20_000 }).toBe(state), get()),
  };
}
const made = (send: DraftSend | null): number => send?.items.filter((i) => i.step === 'created').length ?? 0;

it.each([['cut', 4, 3], ['lost', 4, 3], ['lost', 1, 0], ['cut', 7, 6]] as const)(
  'AC-17-56: mạng đứt (%s) ở thẻ thứ %i → "Đã tạo %i/7"; tắt mở app rồi "Tạo tiếp" → đúng 7 thẻ, đúng thứ tự, không thẻ nào lặp, không hỏi nhầm là trùng', async (how, nth, done) => {
    const t = await planOffice(1);
    const d = drafts(t);
    t.net.breakAt = { nth: t.net.commands + nth, how };
    await d.press();
    const stopped = await d.settled('stopped');
    expect([stopped?.reason, made(stopped)]).toEqual(['station_offline', done]);
    await t.a.app.untilConnection('offline');
    t.net.heal();
    t.a.app.restart();
    await t.a.app.untilConnection('online');
    expect(made(await d.get())).toBe(done);
    await d.press();
    const { items } = await d.settled('finished') ?? { items: [] };
    await expect.poll(async () => (await t.b.board()).cards.length, { timeout: 10_000 }).toBe(8);
    const created = (await t.b.board()).cards.map((c) => c.card).filter((c) => c.title.startsWith('Nháp')).sort((x, y) => x.position - y.position);
    expect(created.map((c) => [c.title, c.state, c.rev])).toEqual(TITLES.map((title) => [title, 'backlog', 1]));
    expect(items.map((i) => (i.step === 'created' ? i.cardId : null))).toEqual(created.map((c) => c.id));
    expect([...t.station.errors, ...t.a.app.errors, ...t.b.app.errors]).toEqual([]);
  }, 60_000,
);
