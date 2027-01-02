// T-17-03: lệnh `board.*`, cài đặt trạm và event audit của bảng việc (F12 R26, F13 R1, F17 R2b, R10, R17, R21).
import { describe, expect, it } from 'vitest';
import {
  AppSettingsSchema, BOARD_EVENT_PAYLOAD_SCHEMAS, BoardGetOutputSchema, BoardSettingsSchema, CardLocalSchema, DEFAULT_BOARD_SETTINGS, DEFAULT_PROJECT_SETTINGS, DOMAIN_EVENT_TYPES,
  ENGINE_COMMANDS, ENGINE_QUERIES, ProjectUpdateInputSchema, SettingsPatchSchema, StationAddressSchema, TopicSchema, applyProjectSettingsPatch,
  domainEventPayloadSchema, topicEventSchema, type CommandName,
} from '../../src/index.ts';
import { PR, card, id } from './fixtures.ts';

const HASH = 'a'.repeat(64);
const c = { projectId: id(11), cardId: id(10) };
const ok = (name: CommandName, input: unknown): boolean => ENGINE_COMMANDS[name].input.safeParse(input).success;
const names = (o: object): string[] => Object.keys(o).filter((k) => k.startsWith('board.')).sort();

it('đủ lệnh và query của plan F17 §5.3', () => {
  expect(names(ENGINE_QUERIES)).toEqual(['board.acceptPreview', 'board.card', 'board.drafts.get', 'board.get', 'board.note.log', 'board.notes', 'board.plan.get', 'board.projects', 'board.status']);
  expect(names(ENGINE_COMMANDS)).toEqual([
    'board.card.accept', 'board.card.comment', 'board.card.move', 'board.card.release', 'board.card.review', 'board.card.save',
    'board.card.setPrLink', 'board.card.start', 'board.confirmCert', 'board.drafts.create', 'board.join', 'board.leave', 'board.linkProject', 'board.note.add', 'board.note.save', 'board.note.want', 'board.notes.decide', 'board.pause',
    'board.plan.discard', 'board.plan.resume', 'board.plan.save', 'board.plan.send', 'board.probe', 'board.resume', 'board.sprint.close', 'board.sprint.open', 'board.stopAll',
  ]);
});

describe('settings.board (F12 R26)', () => {
  const patch = (board: object): boolean => SettingsPatchSchema.safeParse({ board }).success;

  it('R2b: settings.update không ghi được chứng chỉ đã xác nhận, danh tính và trạng thái tạm dừng', () => {
    const cert = { pem: 'x', fingerprint: HASH };
    expect(BoardSettingsSchema.safeParse({ ...DEFAULT_BOARD_SETTINGS, cert }).success).toBe(true);
    expect([patch({ cert }), patch({ cert: null }), patch({ joined: null }), patch({ paused: false }), patch({ resumedAt: 1 })]).toEqual([false, false, false, false, false]);
    expect(patch({ level: 0, address: 'https://192.168.1.10:8443' })).toBe(true);
  });

  it('mặc định theo R12, R13: mức 1, cả ngày, một việc, 10 000 000 token; cài đặt cũ chưa có nhóm này vẫn đọc được', () => {
    expect(DEFAULT_BOARD_SETTINGS).toMatchObject({ level: 1, hours: null, maxSessions: 1, dailyTokens: 10_000_000, paused: false, resumedAt: null });
    expect(BoardSettingsSchema.safeParse(DEFAULT_BOARD_SETTINGS).success).toBe(true);
    expect(AppSettingsSchema.shape.board.safeParse(undefined).success).toBe(true);
    const { resumedAt: _, ...before } = DEFAULT_BOARD_SETTINGS;
    expect(BoardSettingsSchema.parse(before)).toEqual(DEFAULT_BOARD_SETTINGS);
  });

  it('giờ chạy qua nửa đêm được, khoảng rỗng thì không; mức chỉ 0 hoặc 1; ít nhất một việc cùng lúc', () => {
    expect([patch({ hours: { from: '20:00', to: '06:00' } }), patch({ hours: { from: '08:00', to: '08:00' } }), patch({ hours: { from: '24:00', to: '06:00' } })]).toEqual([true, false, false]);
    expect([patch({ level: 2 }), patch({ maxSessions: 0 }), patch({ maxSessions: 1 })]).toEqual([false, false, true]);
  });

  it('địa chỉ trạm chỉ là https và máy, không kèm đăng nhập hay đường dẫn', () => {
    const good = ['https://tram.local', 'https://192.168.1.10:8443', 'https://[fd00::1]:8443'];
    const bad = ['http://tram.local', 'https://an:pw@tram.local', 'https://tram.local/x', 'tram.local:8443'];
    expect([...good, ...bad].filter((a) => StationAddressSchema.safeParse(a).success)).toEqual(good);
  });
});

it('R3: chỉ board.linkProject ghép được project; project.update từ chối và giữ nguyên phần đã ghép', () => {
  const board = { stationProjectId: id(7) };
  expect([DEFAULT_PROJECT_SETTINGS.board, ok('board.linkProject', { projectId: id(11), target: board })]).toEqual([null, true]);
  expect([board, null].some((b) => ProjectUpdateInputSchema.safeParse({ projectId: id(11), settings: { board: b } }).success)).toBe(false);
  expect(applyProjectSettingsPatch({ ...DEFAULT_PROJECT_SETTINGS, board }, { readScope: 'worktree' }).board).toEqual(board);
});

describe('lệnh thẻ', () => {
  it('R28: sửa thẻ cần số bản, tạo thẻ thì không', () => {
    const { title, request, criteria, workflow, size, mode, assigneeId } = card();
    const draft = { title, request, criteria, workflow, size, mode, assigneeId };
    expect(ok('board.card.save', { projectId: id(11), draft })).toBe(true);
    expect([ok('board.card.save', { ...c, expectedRev: 2, draft }), ok('board.card.save', { ...c, draft })]).toEqual([true, false]);
  });

  it('huỷ thẻ, xác nhận xong, ngắt trạm và dừng hết đều phải kèm xác nhận; cần sửa phải kèm lý do', () => {
    const cancel = { ...c, expectedRev: 1, to: 'cancelled' };
    const done = { ...c, expectedRev: 1, verdict: 'done' };
    expect([ok('board.card.move', cancel), ok('board.card.review', done), ok('board.leave', {}), ok('board.stopAll', {})]).toEqual([false, false, false, false]);
    const yes = { confirmed: true };
    expect([ok('board.card.move', { ...cancel, ...yes }), ok('board.card.review', { ...done, ...yes }), ok('board.leave', yes), ok('board.stopAll', yes)]).toEqual([true, true, true, true]);
    expect(ok('board.card.review', { ...c, expectedRev: 1, verdict: 'rework' })).toBe(false);
  });

  it('move chỉ nhận "Sẵn sàng", huỷ hoặc đổi thứ tự', () => {
    expect([ok('board.card.move', { ...c, expectedRev: 1, to: 'ready' }), ok('board.card.move', { ...c, afterId: null })]).toEqual([true, true]);
    expect(['doing', 'review', 'done'].some((to) => ok('board.card.move', { ...c, expectedRev: 1, to, confirmed: true }))).toBe(false);
  });

  it('INV-22: nhận thẻ phải gửi lại mã băm, bản workflow và việc làm lại từ base đã hiện', () => {
    const item: Record<string, unknown> = { cardId: id(10), contentHash: HASH, workflow: { source: 'project', hash: HASH }, fromBase: false };
    const accept = (i: object): boolean => ok('board.card.accept', { projectId: id(11), items: [i] });
    expect(accept(item)).toBe(true);
    for (const key of Object.keys(item)) expect(accept({ ...item, [key]: undefined }), key).toBe(false);
  });

  it('dán link PR chỉ nhận link http(s)', () => {
    expect([ok('board.card.setPrLink', { ...c, prUrl: PR }), ok('board.card.setPrLink', { ...c, prUrl: 'javascript:alert(1)' })]).toEqual([true, false]);
  });
});

it('R10, R24: engine chưa trả giờ cập nhật, cỡ hay workflow thì vẫn đọc được, thành `null`', () => {
  const get = (o: object) => BoardGetOutputSchema.parse({ board: null, local: [], ...o }).syncedAt;
  expect([get({}), get({ syncedAt: null }), get({ syncedAt: 1 })]).toEqual([null, null, 1]);
  const item = { cardId: id(10), contentHash: HASH, agentRequest: 'x', workflow: null, fromBase: false, blocked: null };
  const preview = (o: object) => ENGINE_QUERIES['board.acceptPreview'].output.parse({ items: [{ ...item, ...o }] }).items[0];
  expect(preview({})).toEqual({ ...item, size: null, workflowId: null, pr: null });
  expect(preview({ size: 'S', workflowId: 'implement' })).toMatchObject({ size: 'S', workflowId: 'implement' });
});

it('R23b: màn nhận nói được vì sao làm lại từ base; vắng thì để vắng, giá trị lạ thì cả danh sách bị từ chối, và lúc nhận không gửi lại', () => {
  const item = { cardId: id(10), contentHash: HASH, agentRequest: 'x', workflow: { source: 'project', hash: HASH }, fromBase: true, blocked: null };
  const preview = (o: object) => ENGINE_QUERIES['board.acceptPreview'].output.safeParse({ items: [{ ...item, ...o }] }).data?.items[0]?.fromBaseReason;
  expect([preview({}), preview({ fromBaseReason: 'no_session' }), preview({ fromBaseReason: 'commit_lost' }), preview({ fromBaseReason: 'khac' })]).toEqual([undefined, 'no_session', 'commit_lost', undefined]);
  const { cardId, contentHash, workflow, fromBase } = item;
  const accept = (o: object) => ok('board.card.accept', { projectId: id(11), items: [{ cardId, contentHash, workflow, fromBase, ...o }] });
  expect([accept({}), accept({ fromBaseReason: 'commit_lost' })]).toEqual([true, false]);
});

it('R24: board.get phân biệt vừa mở bảng với hỏi lại; vắng thì để vắng, không thành một trong hai', () => {
  const get = (o: object) => ENGINE_QUERIES['board.get'].input.safeParse({ projectId: id(11), ...o });
  expect([get({}), get({ opened: true }), get({ opened: false })].map((r) => r.data)).toEqual([{ projectId: id(11) }, { projectId: id(11), opened: true }, { projectId: id(11), opened: false }]);
  expect([get({ opened: 'có' }).success, get({ khac: true }).success]).toEqual([false, false]);
});

it('topic board dùng schema riêng', () => {
  expect(TopicSchema.safeParse('board').success).toBe(true);
  const changed = (o: object) => topicEventSchema('board').parse({ type: 'changed', projectId: id(11), ...o });
  expect([changed({}), changed({ cardId: id(1) })]).toMatchObject([{ cardId: null }, { cardId: id(1) }]);
  expect(topicEventSchema(`session:${id(1)}`).safeParse({ type: 'changed', projectId: id(11), cardId: null }).success).toBe(false);
});

it('F13 R1: các event audit có trong danh sách đóng và không nhận nội dung thẻ, lý do tự gõ hay mã giữ', () => {
  const valid = {
    board_card_accepted: { ...c, contentHash: HASH, workflowHash: HASH },
    board_card_claimed: { ...c, sessionId: null },
    board_card_released: { ...c, sessionId: id(20), cause: 'session_not_created' },
    board_station_changed: { change: 'cert_confirmed', fingerprint: HASH },
    board_drafts_sent: { projectId: c.projectId, source: { kind: 'file', hash: HASH }, items: [[0, id(30)]] },
    board_draft_created: { ...c, source: { kind: 'chat', sessionId: id(20), stepRunId: id(21), turn: 2 }, index: 0, commandId: id(30), number: 21 },
    board_notes_sent: { count: 1 },
    board_lessons_chosen: { sprintId: id(40), chosen: 2, dropped: 1 },
  };
  expect(Object.keys(BOARD_EVENT_PAYLOAD_SCHEMAS).sort()).toEqual(Object.keys(valid).sort());
  expect(domainEventPayloadSchema('board_card_released')?.safeParse({ ...valid.board_card_released, cause: 'lý do tự gõ' }).success).toBe(false);
  for (const [type, payload] of Object.entries(valid) as [keyof typeof valid, object][]) {
    expect(DOMAIN_EVENT_TYPES).toContain(type);
    const schema = domainEventPayloadSchema(type);
    expect(schema?.safeParse(payload).success, type).toBe(true);
    for (const extra of ['request', 'reason', 'claimToken']) expect(schema?.safeParse({ ...payload, [extra]: 'x' }).success, `${type}.${extra}`).toBe(false);
  }
});

it('R4: board.status có số thẻ máy này đang giữ; engine chưa đếm thì vắng, không phải 0', () => {
  const status = { connection: 'online', outdated: null, stationVersion: '1.0.0', syncedAt: 1, unsent: 0, waiting: [] };
  const parse = (more: object) => ENGINE_QUERIES['board.status'].output.safeParse({ ...status, ...more });
  expect([parse({}).data?.held, parse({ held: 2 }).data?.held, parse({ held: -1 }).success]).toEqual([undefined, 2, false]);
});

it('R14, R17: lệch phiên bản và thẻ bị từ chối là lý do chờ riêng; session "Dừng hết" giữ lại và lý do bỏ qua thẻ có thể vắng', () => {
  const status = { connection: 'version_mismatch', outdated: 'app', stationVersion: '2.0.0', syncedAt: 1, unsent: 0 };
  const waiting = [{ reason: 'version_mismatch' }, { reason: 'board_unavailable' }, { reason: 'card_refused', value: 2 }];
  const { output } = ENGINE_QUERIES['board.status'];
  expect([output.parse({ ...status, waiting }).waitingSessions, output.parse({ ...status, waiting, waitingSessions: 3 }).waitingSessions]).toEqual([undefined, 3]);
  const local = { cardId: id(10), accept: 'accepted', sessionId: null, needsPrLink: false };
  const refused = (startRefused?: string) => CardLocalSchema.safeParse({ ...local, ...(startRefused && { startRefused }) }).success;
  expect([refused(), refused('card_claimed'), refused('other'), refused('chu-la')]).toEqual([true, true, true, false]);
});
