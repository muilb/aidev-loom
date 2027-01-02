// T-17-52: lệnh sửa thẻ, sprint và cửa gửi duy nhất (F17 R5, R8, R9, R21, R22, R24, R28, R30; AC-17-14, AC-17-15, AC-17-30; INV-23).
import type { ApiInput } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { outgoing } from '@aidev/service-station-link';
import { describe, expect, it, vi } from 'vitest';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';
import { HELLO } from '@aidev/service-station-link/testing';

const C = { projectId: LOCAL, cardId: card(1).card.id };
const AT = { ...C, expectedRev: 3 };
const SECRET = `ghp_${'a1B2'.repeat(9)}`;
const PEM_BODY = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC';
const draft = (over: object = {}): ApiInput<'board.card.save'>['draft'] => ({
  title: 'Lọc', request: 'Lọc theo ngày', criteria: ['Có ô chọn ngày'], workflow: 'implement', size: 'S', mode: 'agent', assigneeId: ID, ...over,
});
const sprint = (over: object = {}) => ({ name: 'S1', goal: 'Lọc', startsOn: '2027-01-01', endsOn: '2027-01-14', ...over });

async function setup(linkedId: string | null = ID) {
  const s = await station();
  s.board = board([card(1)]);
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId }), link: () => true });
  await e.until('online');
  const sent = () => s.seen.filter((r) => r.path === '/v1/commands').map((r) => r.body as { commandId: string; name: string; input: Record<string, unknown> });
  return { s, env, sent };
}

it('AC-17-15: mỗi lệnh gửi đúng tên và đúng các trường đã khai báo, mỗi lần một commandId', async () => {
  const { env, sent } = await setup();
  await expect(env.call('board.card.save', { projectId: LOCAL, draft: draft() })).resolves.toEqual({ id: ID });
  await expect(env.call('board.card.save', { ...AT, draft: draft() })).resolves.toEqual({ id: C.cardId });
  await env.call('board.card.move', { ...AT, to: 'ready' });
  await env.call('board.card.move', { ...AT, to: 'cancelled', confirmed: true });
  await env.call('board.card.move', { ...C, afterId: null });
  await env.call('board.card.comment', { ...C, text: 'Xong chưa?' });
  await env.call('board.card.review', { ...AT, verdict: 'done', confirmed: true });
  await env.call('board.card.review', { ...AT, verdict: 'rework', reason: 'Thiếu test' });
  await expect(env.call('board.sprint.open', { projectId: LOCAL, sprint: sprint() })).resolves.toEqual({ id: ID });
  await env.call('board.sprint.close', { projectId: LOCAL, sprintId: EPOCH, toBacklog: [C.cardId], toNext: [], next: null });
  const at = { cardId: C.cardId, expectedRev: 3 };
  expect(sent().map((c) => [c.name, c.input])).toEqual([
    ['card.create', { projectId: ID, draft: draft() }],
    ['card.update', { ...at, draft: draft() }],
    ['card.move', { ...at, to: 'ready' }],
    ['card.move', { ...at, to: 'cancelled' }],
    ['card.order', { cardId: C.cardId, afterId: null }],
    ['card.comment', { cardId: C.cardId, text: 'Xong chưa?' }],
    ['card.review', { ...at, rework: null }],
    ['card.review', { ...at, rework: 'Thiếu test' }],
    ['sprint.open', { projectId: ID, sprint: sprint() }],
    ['sprint.close', { sprintId: EPOCH, toBacklog: [C.cardId], toNext: [], next: null }],
  ]);
  expect(new Set(sent().map((c) => c.commandId)).size).toBe(10);
});

it('AC-17-14: khoá mẫu ở mọi ô chữ, kể cả khoá riêng bị tách dòng → không byte nào của khoá tới trạm', async () => {
  const { s, env, sent } = await setup();
  const pem = [`-----BEGIN ${'PRIVATE'} KEY-----`, PEM_BODY, PEM_BODY, `-----END ${'PRIVATE'} KEY-----`];
  const text = `dùng ${SECRET} nhé`;
  await env.call('board.card.save', { projectId: LOCAL, draft: draft({ title: text, request: `${text}\n${pem.join('\n')}`, criteria: ['Giữ mục này', ...pem, text] }) });
  await env.call('board.card.save', { ...AT, draft: draft({ criteria: [text] }) });
  await env.call('board.card.comment', { ...C, text });
  await env.call('board.card.review', { ...AT, verdict: 'rework', reason: text });
  await env.call('board.sprint.open', { projectId: LOCAL, sprint: sprint({ name: text, goal: text }) });
  await env.call('board.sprint.close', { projectId: LOCAL, sprintId: EPOCH, toBacklog: [], toNext: [], next: sprint({ goal: text }) });
  await env.call('board.join', { code: 'A1'.repeat(13), deviceName: text });
  expect(s.seen.filter((r) => r.body !== null)).toHaveLength(7);
  expect(JSON.stringify(s.seen.map((r) => [r.path, r.body]))).not.toMatch(new RegExp(`${SECRET}|${PEM_BODY}`));
  expect(sent()[0]?.input['draft']).toMatchObject({ title: 'dùng [REDACTED] nhé', criteria: ['Giữ mục này', '[REDACTED]', 'dùng [REDACTED] nhé'] });
});

it('trường không khai báo, hoặc che xong dài quá trần → từ chối trước khi gửi', async () => {
  expect(() => outgoing('card.comment', { cardId: ID, text: 'x', path: 'C:/x' } as never)).toThrow('invalid_input');
  const { env, sent } = await setup();
  const long = draft({ title: `${'a'.repeat(185)} token=abcd` });
  expect(await env.callError('board.card.save', { projectId: LOCAL, draft: long })).toMatchObject({ code: 'invalid_input', fieldErrors: { 'draft.title': 'too_big' } });
  expect(sent()).toEqual([]);
});

it.each([
  ['card_changed', 'conflict', 'card_changed'], ['not_found', 'not_found', 'station_not_found'],
  ['move_refused', 'conflict', 'transition_not_allowed', { refusal: 'not_ready' }],
])('trạm từ chối %s → %s / %s', async (refused, code, reason, details = undefined) => {
  const { s, env } = await setup();
  s.refuse = refused;
  expect(await env.callError('board.card.move', { ...AT, to: 'ready' })).toMatchObject({ code, reason, ...(details && { details }) });
});

it('project chưa ghép → không gửi; mất mạng → báo ngay và không gửi lại sau', async () => {
  const off = await setup(null);
  expect((await off.env.callError('board.card.comment', { ...C, text: 'x' })).reason).toBe('project_not_linked');
  expect(off.sent()).toEqual([]);
  const { s, env } = await setup();
  await s.close();
  expect((await env.callError('board.card.comment', { ...C, text: 'x' })).reason).toBe('station_offline');
  const back = await station(s.cert, s.port);
  await vi.waitFor(async () => expect((await env.call('board.status', {})).connection).toBe('online'), { timeout: 5000 });
  expect(back.paths()).not.toContain('/v1/commands');
});

it('AC-17-30: lệch phiên bản → vẫn xem bản cũ, nói rõ bên cần cập nhật; trạm chỉ nhận câu hỏi phiên bản', async () => {
  const { s, env } = await setup();
  await env.call('board.get', { projectId: LOCAL });
  await vi.waitFor(() => expect(s.streams).toHaveLength(1), { timeout: 10_000 });
  await s.close();
  const newer = await station(s.cert, s.port);
  newer.hello = { ...HELLO, protocol: HELLO.protocol + 1, version: '2.0.0' };
  await vi.waitFor(async () => expect(await env.call('board.status', {})).toMatchObject({ connection: 'version_mismatch', outdated: 'app', stationVersion: '2.0.0' }), { timeout: 5000 });
  expect(await env.callError('board.card.comment', { ...C, text: 'x' })).toMatchObject({ code: 'unsupported', reason: 'station_version' });
  expect((await env.call('board.get', { projectId: LOCAL })).board?.cards).toHaveLength(1);
  expect(new Set(newer.paths())).toEqual(new Set(['/v1/hello']));
});

it('trạm đã làm nhưng mất câu trả lời → gửi lại bằng cùng mã; vẫn mất thì bấm lại cũng cùng mã, sửa chữ hoặc để lâu là mã mới', async () => {
  const { s, env, sent } = await setup();
  const say = (text: string) => env.call('board.card.comment', { ...C, text });
  const ids = () => sent().map((c) => c.commandId);
  s.dropReplies = 1;
  await say('a');
  expect([ids().length, new Set(ids()).size]).toEqual([2, 1]);
  await say('a');
  expect(new Set(ids()).size).toBe(2);

  s.dropReplies = 6;
  for (const text of ['b', 'c', 'd']) await expect(say(text)).rejects.toMatchObject({ error: { reason: 'station_offline' } });
  const [b, , c, , d] = ids().slice(3);
  await say('d sửa');
  await say('b');
  await say('b');
  env.setNow(1_700_000_000_000 + 600_000);
  await say('d');
  const [edited, again, next, late] = ids().slice(9);
  expect(again).toBe(b);
  for (const id of [edited, next, late]) expect([b, c, d]).not.toContain(id);

  s.refuse = 'card_changed';
  await expect(say('e')).rejects.toMatchObject({ error: { reason: 'card_changed' } });
  expect(ids()).toHaveLength(14);
});

describe('T-17-94 (R49): dấu "AI đề xuất" khi nhận điều kiện xong', () => {
  const save = { ...AT, draft: draft(), suggested: ['Có ô chọn ngày'] };
  const at = { cardId: C.cardId, expectedRev: 3, draft: draft() };

  it('trạm biết dấu này → gửi một lần, kèm các dòng', async () => {
    const { env, sent } = await setup();
    await env.call('board.card.save', save);
    expect(sent().map((c) => c.input)).toEqual([{ ...at, suggested: save.suggested }]);
  });

  it('trạm cũ từ chối vì trường lạ → gửi lại không kèm, mã lệnh mới; thẻ vẫn lưu', async () => {
    const { s, env, sent } = await setup();
    s.refuseCommand = 'invalid_input';
    // Như trạm cũ: schema kín không có `suggested`, nên chỉ bản không kèm mới qua.
    s.unknownField = 'suggested';
    await expect(env.call('board.card.save', save)).resolves.toEqual({ id: C.cardId });
    expect(sent().map((c) => c.input)).toEqual([{ ...at, suggested: save.suggested }, at]);
    expect(new Set(sent().map((c) => c.commandId)).size).toBe(2);
  });

  it.each(['card_changed', 'not_found', 'internal', 'revoked'])('trạm từ chối vì lý do khác (%s) → báo lỗi, không gửi lại', async (code) => {
    const { s, env, sent } = await setup();
    s.refuseCommand = code;
    await env.callError('board.card.save', save);
    expect(sent()).toHaveLength(1);
  });

  it('gửi lại mà vẫn bị từ chối, hoặc lệnh không có dấu → báo lỗi, không lặp', async () => {
    const { s, env, sent } = await setup();
    s.refuseCommand = 'invalid_input';
    expect(await env.callError('board.card.save', save)).toMatchObject({ reason: 'station_reply' });
    expect(sent()).toHaveLength(2);
    await env.callError('board.card.save', { ...AT, draft: draft() });
    expect(sent()).toHaveLength(3);
  });
});
