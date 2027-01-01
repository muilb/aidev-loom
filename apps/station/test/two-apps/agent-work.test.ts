// T-17-32: mức 0 với trạm thật và agent giả (F17 R7, R10, R11, R15, R16; INV-22, INV-24): nhận, bấm "Bắt đầu", duyệt; nội dung đổi sau khi
// nhận; hai máy cùng xin một thẻ; việc lỗi hoặc bị từ chối (R20).
import { expect, it } from 'vitest';
import { git, NEWS, NO_AGENT, PR_URL, SLOW, stationBytes, team } from './agents.ts';

it.skipIf(NO_AGENT)('AC-17-03, AC-17-22: đã nhận thì chưa chạy, kể cả mở lại app; bấm "Bắt đầu" → agent nhận đúng chữ đã hiện, qua hai lần duyệt thì có PR và thẻ sang "Chờ review"', async () => {
  const { station, a, desk, ready } = await team();
  const b = await desk();
  const id = await ready([b], { size: 'M' });
  expect(await b.refused('card.start', { cardId: id, expectedRev: await b.rev(id) })).toBe('not_accepted');

  const [shown] = await b.accept();
  b.app.restart();
  await b.app.untilConnection('online');
  await b.sees(id, { state: 'ready' });
  expect([await b.accepted(id), b.sessions(), b.turns]).toEqual(['accepted', 0, []]);
  expect((await a.card(id))?.claim).toBeNull();

  const sessionId = await b.start(id);
  await a.sees(id, { state: 'doing' });
  expect((await a.card(id))?.claim).toMatchObject({ memberId: (await a.card(id))?.card.assigneeId });
  expect(await b.approve(sessionId, 'approve-plan', 'approve')).toBe('succeeded');
  await a.sees(id, { state: 'review', prUrl: PR_URL, blocked: null });
  expect(shown?.agentRequest).toContain('Thêm nút xuất');
  expect(b.turns.map((t) => [t.step, t.prompt.includes(shown?.agentRequest ?? '?')])).toEqual([['plan', true], ['code', true]]);
  expect(b.sessions()).toBe(1);
  expect([...station.errors, ...a.app.errors, ...b.app.errors]).toEqual([]);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-05: An sửa yêu cầu sau khi Bình nhận → "Cần nhận lại", không chạy và không giữ thẻ; nhận lại thì agent nhận chữ mới', async () => {
  const { a, desk, ready } = await team();
  const b = await desk();
  const id = await ready([b]);
  await b.accept();
  const before = await b.rev(id);
  const { title, criteria, workflow, size, mode, assigneeId } = (await a.card(id))?.card ?? {};
  await a.run('card.save', { cardId: id, expectedRev: before, draft: { title, criteria, workflow, size, mode, assigneeId, request: 'Thêm nút nhập' } });
  await b.sees(id, { request: 'Thêm nút nhập', state: 'ready' });

  expect(await b.accepted(id)).toBe('stale');
  expect(await b.refused('card.start', { cardId: id, expectedRev: await b.rev(id) })).toBe('not_accepted');
  // Màn hình còn bản cũ: cũng không chạy.
  expect(await b.refused('card.start', { cardId: id, expectedRev: before })).toBe('card_changed');
  expect([b.sessions(), b.turns, (await a.card(id))?.claim]).toEqual([0, [], null]);

  await b.accept();
  expect(await b.approve(await b.start(id), 'approve')).toBe('succeeded');
  expect(b.turns.map((t) => [t.prompt.includes('Thêm nút nhập'), t.prompt.includes('Thêm nút xuất')])).toEqual([[true, false], [true, false]]);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-04: hai máy của Bình cùng bấm "Bắt đầu" → một máy được; máy kia báo đã có người giữ và không tạo session', async () => {
  const { station, a, desk, ready } = await team();
  const desks = [await desk(), await desk()];
  const id = await ready(desks);
  for (const d of desks) await d.accept();
  const input = { cardId: id, expectedRev: await a.rev(id) };
  const sent = () => station.requests.filter((r) => r === 'POST /v1/commands').length;
  const before = sent();
  const tries = await Promise.all(desks.map((d) => d.run('card.start', input).then(() => 'được', (e: unknown) => String(e))));
  // Cả hai đã hỏi trạm: máy thua không phải vì tự thấy bảng đã đổi.
  expect(sent()).toBe(before + 2);

  const won = tries.indexOf('được');
  expect(tries[1 - won]).toContain('"reason":"card_claimed"');
  expect(desks.map((d) => d.sessions())).toEqual(won === 0 ? [1, 0] : [0, 1]);
  await a.sees(id, { state: 'doing' });
  expect(station.db().prepare("SELECT count(*) AS n FROM changes WHERE card_id = ? AND action = 'card.claim'").get(id)).toEqual({ n: 1 });
}, SLOW);

it.skipIf(NO_AGENT).each([
  ['agent lỗi', () => ({ fail: 'MOC-CHI-TIET-LOI' }), 'internal_error'], ['Bình từ chối ở bước duyệt', () => ({}), 'approval_rejected'],
] as const)('AC-17-27: %s → thẻ ở lại "Đang làm" với cờ "bị chặn" cho cả nhóm, không session mới, kể cả sau khi mở lại app', async (_, agent, reason) => {
  const { station, a, desk, ready } = await team();
  const b = await desk({ agent });
  const id = await ready([b]);
  await b.accept();
  const sessionId = await b.start(id);
  if (reason === 'approval_rejected') await b.reject(sessionId, 'MOC-GHI-CHU-DUYET');
  expect(await b.stopsAt(sessionId)).toBe('failed');
  await a.sees(id, { state: 'doing', blocked: { reason }, prUrl: null });
  expect((await a.card(id))?.claim).not.toBeNull();

  const turns = b.turns.length;
  b.app.restart();
  await b.app.untilConnection('online');
  // Thêm một việc mới tới máy này sau khi nối lại: máy đã có dịp tự chạy thêm, nếu có làm vậy.
  await ready([b], { title: 'Việc sau' });
  expect([b.sessions(), b.turns.length]).toEqual([1, turns]);
  await a.sees(id, { state: 'doing', blocked: { reason } });
  // Nhóm chỉ thấy mã lý do; chi tiết ở lại máy này (R30).
  await station.stop();
  expect(stationBytes(station).includes('MOC-')).toBe(false);
}, SLOW);

it.skipIf(NO_AGENT)('R15: giữ được thẻ nhưng không tạo được session → thẻ về "Sẵn sàng" kèm lý do cho cả nhóm, không còn ai giữ', async () => {
  const { a, desk, ready } = await team();
  const b = await desk();
  const id = await ready([b]);
  await b.accept();
  // Base của session biến mất sau khi nhận: chỉ lúc tạo session mới biết.
  const repo = b.app.engine().services.db.prepare('SELECT path FROM projects WHERE id = ?').get<{ path: string }>(b.projectId)?.path ?? '';
  git(repo, 'remote', 'remove', 'origin');
  git(repo, 'branch', '-m', 'main', 'khac');
  await expect(b.start(id)).rejects.toThrow('base_unavailable');
  const reason = () => a.app.query<{ log: unknown }>('board.card', { projectId: a.projectId, cardId: id }).then((c) => JSON.stringify(c.log));
  await expect.poll(reason).toContain('App không tạo được session (base_unavailable)');
  await a.sees(id, { state: 'ready' });
  expect([(await a.card(id))?.claim, b.sessions()]).toEqual([null, 0]);
}, SLOW);

it.skipIf(NO_AGENT)('T-06-70: máy thiếu agent cho một bước phải chạy → nói lý do, không hỏi trạm nên thẻ không đổi gì; đặt agent lại thì bắt đầu được', async () => {
  const { a, desk, ready } = await team();
  const b = await desk();
  const id = await ready([b]);
  await b.accept();
  const agent = (model: string) => b.app.command('settings.update', { agents: { roles: { implementer: { chain: [{ provider: 'fake', model }] } } } });
  const before = await a.card(id);
  await agent('khong-co');
  await expect(b.start(id)).rejects.toThrow('agent_unavailable');
  expect([await a.card(id), b.sessions()]).toEqual([before, 0]);
  await agent('fake-large');
  await b.start(id);
  await a.sees(id, { state: 'doing' });
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-32: yêu cầu gần chạm trần, có ký tự đổi hướng chữ → agent nhận đúng từng ký tự như màn nhận đã hiện', async () => {
  const { desk, ready } = await team();
  const b = await desk();
  const request = `${'a'.repeat(19_000)}\u202E${'b'.repeat(899)}`;
  const id = await ready([b], { request, criteria: ['Test đạt'] });
  const [shown] = await b.accept();
  expect(shown?.agentRequest).toBe(`${request}\n\nDone when:\n- Test đạt`);
  await b.stopsAt(await b.start(id));
  expect(b.turns.map((t) => [t.step, t.prompt.includes(shown?.agentRequest ?? '?')])).toEqual([['plan', true], ['code', true]]);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-26: repo không có remote nên máy không tự tạo được PR → thẻ ở lại "Đang làm" và nhắc dán link; dán link → "Chờ review"', async () => {
  const { a, desk, ready } = await team();
  const b = await desk({ remote: false });
  const id = await ready([b]);
  await b.accept();
  const sessionId = await b.start(id);
  expect(await b.approve(sessionId, 'approve')).toBe('succeeded');
  await expect.poll(() => b.needsPrLink(id), NEWS).toBe(true);
  await a.sees(id, { state: 'doing', prUrl: null, blocked: null });
  await b.run('card.setPrLink', { cardId: id, prUrl: PR_URL });
  await a.sees(id, { state: 'review', prUrl: PR_URL });
  expect([await b.needsPrLink(id), b.sessions()]).toEqual([false, 1]);
}, SLOW);

it.skipIf(NO_AGENT)('AC-17-63, R11: thẻ có bình luận trước và sau khi nhận → lần nhận còn nguyên, và bình luận không có trong prompt của bước nào', async () => {
  const { station, a, desk, ready } = await team();
  const b = await desk();
  const id = await ready([b], { size: 'M' });
  await a.run('card.comment', { cardId: id, text: 'MOC-TRUOC-KHI-NHAN' });
  const [shown] = await b.accept();
  await b.run('card.comment', { cardId: id, text: 'MOC-SAU-KHI-NHAN' });
  expect(await b.accepted(id)).toBe('accepted');
  expect(await b.approve(await b.start(id), 'approve-plan', 'approve')).toBe('succeeded');

  expect(station.db().prepare('SELECT count(*) AS n FROM comments WHERE card_id = ?').get(id)).toEqual({ n: 2 });
  expect(shown?.agentRequest).not.toContain('MOC-');
  expect(b.turns.map((t) => [t.step, t.prompt.includes('Thêm nút xuất'), t.prompt.includes('MOC-')])).toEqual([['plan', true, false], ['code', true, false]]);
}, SLOW);

it.skipIf(NO_AGENT)('INV-22: Bình nhận thẻ ở một máy → máy kia của Bình không tự chạy thẻ đó và không bắt đầu được, chỉ chạy thẻ đã nhận ở chính nó', async () => {
  const { a, desk, ready } = await team();
  const first = await desk();
  const second = await desk({ board: { level: 1 } });
  const desks = [first, second];
  const [elsewhere, here] = [await ready(desks, { request: 'Nhận ở máy một' }), await ready(desks, { request: 'Nhận ở máy hai' })];
  await first.accept([elsewhere]);
  expect(await second.accepted(elsewhere)).not.toBe('accepted');
  await second.accept([here]);
  // Thẻ nhận ở máy một đứng trên: máy hai đã xét bảng và bỏ qua nó.
  await a.sees(here, { state: 'doing' });
  expect(await second.refused('card.start', { cardId: elsewhere, expectedRev: await second.rev(elsewhere) })).toBe('not_accepted');
  await expect.poll(() => second.turns.length, NEWS).toBeGreaterThan(0);

  expect(second.turns.filter((t) => t.prompt.includes('Nhận ở máy một'))).toEqual([]);
  expect([first.sessions(), second.sessions()]).toEqual([0, 1]);
  expect((await a.card(elsewhere))).toMatchObject({ card: { state: 'ready' }, claim: null });
}, SLOW);
