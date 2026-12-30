// Lập sprint (F17 R36, R37; AC-17-46 phần engine; T-17-77): bản nháp ở máy này, không gửi gì tới trạm.
import type { SprintPlan } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import { CODE, ID, JOINED, KEY, LOCAL, board, card, engine, reason, station } from './setup.ts';

const OTHER = '01J0000000000000000000000C';
const items = Array.from({ length: 9 }, (_, n) => ({ cardId: `01J0000000000000000000010${n}`, rev: 1, assigneeId: n < 5 ? ID : null, size: null })).reverse();
const plan: SprintPlan = { sprint: { name: 'Sprint 3', goal: 'Xong đăng nhập', startsOn: '2027-01-04', endsOn: null }, items };

async function setup(linked: string | null = ID) {
  const s = await station();
  s.projects = [ID, OTHER].map((id) => ({ id, key: 'WS', name: 'web-shop', repoUrl: null }));
  let linkedId = linked;
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, {
    get: (id) => (id === LOCAL ? { remote: null, linkedId } : undefined), link: (_id, next) => ((linkedId = next), true),
  });
  await e.until('online');
  const save = () => env.call('board.plan.save', { projectId: LOCAL, planRev: 0, plan });
  const current = async () => (await env.call('board.plan.get', { projectId: LOCAL })).current;
  const link = (target: { stationProjectId: string } | null) => env.call('board.linkProject', { projectId: LOCAL, target });
  /** Các tin "plan" đã phát. */
  const told = () => env.published.filter((p) => p.topic === 'board').flatMap((p) => p.events as { type: string }[]).filter((x) => x.type === 'plan');
  return { s, e, env, save, current, link, told };
}

it('AC-17-46: soạn 9 thẻ → đọc lại còn nguyên người và thứ tự; trạm không nhận lệnh nào, không ghi event nào', async () => {
  const t = await setup();
  const told = t.env.events.length;
  expect(await t.current()).toBeNull();
  await t.save();
  expect(await t.current()).toEqual({ rev: 1, plan, send: null });
  expect([t.s.seen.filter((r) => r.path === '/v1/commands').length, t.env.events.length]).toEqual([0, told]);
  await t.env.call('board.plan.discard', { projectId: LOCAL, planRev: 1, confirmed: true });
  expect(await t.current()).toBeNull();
});

it('R37: lưu hoặc bỏ bản nháp → phát tin "plan" chỉ chở projectId; bị từ chối thì không phát', async () => {
  const t = await setup();
  const one = { type: 'plan', projectId: LOCAL };
  await t.save();
  expect(t.told()).toEqual([one]);
  expect(await reason(t.e, 'board.plan.save', { projectId: LOCAL, planRev: 0, plan })).toBe('plan_changed');
  expect(await reason(t.e, 'board.plan.discard', { projectId: LOCAL, planRev: 0, confirmed: true })).toBe('plan_changed');
  expect(t.told()).toEqual([one]);
  await t.env.call('board.plan.discard', { projectId: LOCAL, planRev: 1, confirmed: true });
  expect(t.told()).toEqual([one, one]);
});

it('project chưa ghép → project_not_linked, không lưu', async () => {
  const t = await setup(null);
  expect(await reason(t.e, 'board.plan.save', { projectId: LOCAL, planRev: 0, plan })).toBe('project_not_linked');
  expect(await t.current()).toBeNull();
});

it('R37: ghép lại đúng project đó → còn bản nháp; bỏ ghép hoặc ghép sang project khác → mất', async () => {
  const t = await setup();
  await t.save();
  await t.link({ stationProjectId: ID });
  expect((await t.current())?.plan).toEqual(plan);
  await t.link({ stationProjectId: OTHER });
  expect(await t.current()).toBeNull();
  await t.save();
  await t.link(null);
  expect(await t.current()).toBeNull();
});

/** Ngắt nối, hoặc trạm thu hồi khoá. */
const drop = {
  'ngắt nối': (t: Awaited<ReturnType<typeof setup>>) => t.env.call('board.leave', { confirmed: true }),
  async 'khoá bị thu hồi'(t: Awaited<ReturnType<typeof setup>>) {
    t.s.refuse = 'revoked';
    await t.env.callError('board.projects', { projectId: LOCAL });
    await t.e.until('revoked');
    t.s.refuse = null;
  },
};
const rejoin = async (t: Awaited<ReturnType<typeof setup>>, s: Awaited<ReturnType<typeof station>>) => {
  const { fingerprint } = await t.env.call('board.probe', { address: s.address });
  await t.env.call('board.confirmCert', { address: s.address, fingerprint });
  await t.env.call('board.join', { code: CODE, deviceName: 'Máy A' });
};

it.each(['ngắt nối', 'khoá bị thu hồi'] as const)('R37: %s → bản nháp còn; nối lại đúng người, đúng trạm → vẫn còn, soạn tiếp được', async (how) => {
  const t = await setup();
  await t.save();
  await drop[how](t);
  expect((await t.current())?.plan).toEqual(plan);
  await rejoin(t, t.s);
  expect(await t.current()).toEqual({ rev: 1, plan, send: null });
  expect((await t.env.call('board.plan.save', { projectId: LOCAL, planRev: 1, plan })).rev).toBe(2);
});

it.each([['người khác', 'ngắt nối'], ['người khác', 'khoá bị thu hồi'], ['trạm khác', 'ngắt nối'], ['trạm khác', 'khoá bị thu hồi']] as const)(
  'R37: nối lại với %s sau khi %s → bản nháp của lần nối trước mất, project vẫn ghép', async (who, how) => {
    const t = await setup();
    await t.save();
    await drop[how](t);
    const next = who === 'trạm khác' ? await station() : t.s;
    // Trạm nào cũng tự đặt mã thành viên, nên trạm khác thì mã khác.
    next.memberId = OTHER;
    next.projects = t.s.projects;
    await rejoin(t, next);
    expect(await t.current()).toBeNull();
    expect((await t.env.call('board.projects', { projectId: LOCAL })).linkedId).toBe(ID);
    // Bản nháp soạn sau khi nối thuộc về người mới.
    await t.save();
    await drop['ngắt nối'](t);
    await rejoin(t, next);
    expect((await t.current())?.plan).toEqual(plan);
  },
);
/** Hai thẻ đủ mục trên trạm, kế hoạch giao cả hai cho An. */
async function twoCards() {
  const t = await setup();
  const cards = [1, 2].map((n) => card(n, { request: 'Làm', criteria: ['Xong'] }));
  t.s.board = board(cards, { members: [{ id: ID, name: 'An', devices: [] }] });
  await t.env.call('board.plan.save', {
    projectId: LOCAL, planRev: 0,
    plan: { sprint: { ...plan.sprint, endsOn: '2027-01-15' }, items: cards.map((c) => ({ cardId: c.card.id, rev: 1, assigneeId: ID, size: 'S' as const })) },
  });
  const commands = () => t.s.seen.filter((r) => r.path === '/v1/commands').map((r) => r.body as { commandId: string; name: string; input: { expectedRev?: number } });
  const settled = (state: string) => vi.waitFor(async () => expect((await t.current())?.send?.state).toBe(state), { timeout: 10_000 });
  return { ...t, cards, commands, settled };
}
const NEW = { sprint: 'new', close: null } as const;

it('AC-17-49: board.plan.send → trả về ngay, gửi đúng thứ tự lệnh với số bản trạm trả về, báo tiến độ qua tin "plan"', async () => {
  const t = await twoCards();
  const saved = t.told().length;
  const first = await t.env.call('board.plan.send', { projectId: LOCAL, planRev: 1, confirmed: true, into: NEW });
  expect(first.send?.state).toBe('sending');
  await t.settled('finished');
  expect(t.commands().map((c) => [c.name, c.input.expectedRev])).toEqual([['sprint.open', undefined], ['card.update', 1], ['card.move', 2], ['card.update', 1], ['card.move', 2]]);
  expect(t.told().length - saved).toBe(5);
});

it('AC-17-51: mất câu trả lời của lệnh đầu của một thẻ → dừng; "Đưa tiếp" gửi lại đúng mã đó rồi đi hết', async () => {
  const t = await twoCards();
  // Cửa gửi tự gửi lại một lần, nên phải mất hai câu trả lời thì mới dừng.
  t.s.dropAfter = 1;
  t.s.dropReplies = 2;
  await t.env.call('board.plan.send', { projectId: LOCAL, planRev: 1, confirmed: true, into: NEW });
  await t.settled('stopped');
  expect((await t.current())?.send?.reason).toBe('station_offline');
  t.s.board = { ...board(t.cards), sprints: [{ name: 'Sprint 3', goal: '', startsOn: '2027-01-04', endsOn: '2027-01-15', id: ID, projectId: ID, state: 'open' }] };
  await t.env.call('board.plan.resume', { projectId: LOCAL, planRev: (await t.current())?.rev ?? 0, confirmed: true });
  await t.settled('finished');
  const ids = t.commands().map((c) => c.commandId);
  expect([new Set(ids).size, new Set(ids.slice(1, 4)).size]).toEqual([5, 1]);
});

it('AC-17-48, R37: chưa sẵn sàng thì trạm không nhận lệnh nào; bỏ ghép giữa lúc gửi thì dừng', async () => {
  const t = await twoCards();
  t.s.board = board([]);
  expect(await reason(t.e, 'board.plan.send', { projectId: LOCAL, planRev: 1, confirmed: true, into: NEW })).toBe('plan_not_ready');
  expect(t.commands()).toEqual([]);
  const u = await twoCards();
  u.s.onCommand = () => u.link(null);
  await u.env.call('board.plan.send', { projectId: LOCAL, planRev: 1, confirmed: true, into: NEW });
  await vi.waitFor(async () => expect(await u.current()).toBeNull());
  await new Promise((later) => setTimeout(later, 50));
  expect(u.commands()).toHaveLength(1);
});
