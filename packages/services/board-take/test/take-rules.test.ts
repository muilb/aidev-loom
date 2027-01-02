// T-17-37 phần 1: điều kiện tự lấy thẻ và lý do chờ (F17 R12, R13, R14; AC-17-07 phần luật).
import { BoardStatusSchema, DEFAULT_BOARD_SETTINGS, WAIT_REASONS } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { decideTake, type TakeCard, type TakeSnapshot } from '../src/take-rules.ts';

type Over = Partial<Omit<TakeSnapshot, 'settings'>> & { settings?: Partial<TakeSnapshot['settings']> };
const now = ({ settings, ...over }: Over = {}): TakeSnapshot => ({
  connection: 'online', unread: false, clock: '10:00', sessions: 0, approvals: 0, failedStreak: 0, tokensToday: 0, ...over, settings: { ...DEFAULT_BOARD_SETTINGS, ...settings },
});
const card = (cardId: string, over: Partial<TakeCard> = {}): TakeCard => ({
  cardId, projectId: 'p1', position: 1, rev: 1, accept: 'accepted', projectTrusted: true, workflowTrusted: true, agentReady: true, pr: null, ...over,
});
const TAKEN = { cardId: 'a', waiting: [] };

it('mặc định đủ điều kiện → lấy thẻ trên cùng; mức 0 hoặc không có thẻ → không lấy và không nêu lý do', () => {
  expect(decideTake(now(), [card('b', { position: 5 }), card('a', { position: 2 })])).toEqual(TAKEN);
  expect(decideTake(now({ settings: { level: 0 }, connection: 'offline' }), [card('a')])).toEqual({ cardId: null, waiting: [] });
  expect(decideTake(now({ connection: 'offline' }), [])).toEqual({ cardId: null, waiting: [] });
});

it.each<[string, Over, Over, object]>([
  ['mất nối', { connection: 'online' }, { connection: 'offline' }, { reason: 'offline' }],
  ['AC-17-36: trạm khác phiên bản', { connection: 'online' }, { connection: 'version_mismatch' }, { reason: 'version_mismatch' }],
  ['tạm dừng', {}, { settings: { paused: true } }, { reason: 'paused' }],
  ['số session, mặc định 1', { sessions: 0 }, { sessions: 1 }, { reason: 'sessions_full', value: 1 }],
  ['số session người dùng đặt', { sessions: 2, settings: { maxSessions: 3 } }, { sessions: 3, settings: { maxSessions: 3 } }, { reason: 'sessions_full', value: 3 }],
  ['AC-17-07: 3 việc chờ duyệt', { approvals: 2 }, { approvals: 3 }, { reason: 'approvals_full', value: 3 }],
  ['AC-17-07: 2 việc lỗi liên tiếp', { failedStreak: 1 }, { failedStreak: 2 }, { reason: 'failed_streak', value: 2 }],
  ['AC-17-07: trần token trong ngày', { tokensToday: 9_999_999 }, { tokensToday: 10_000_000 }, { reason: 'daily_tokens', value: 10_000_000 }],
])('%s: ngay dưới giới hạn thì lấy, chạm giới hạn thì chờ', (_, below, at, reason) => {
  expect(decideTake(now(below), [card('a')])).toEqual(TAKEN);
  expect(decideTake(now(at), [card('a')])).toEqual({ cardId: null, waiting: [reason] });
});

it('đang nối mà không bảng nào tải được → luôn nêu lý do, dù không có thẻ nào trong tay; mất nối hay lệch phiên bản thì nêu đúng cái đó; mức 0 thì thôi', () => {
  const at = (over: Over, cards: TakeCard[] = []) => decideTake(now({ unread: true, ...over }), cards);
  expect([at({}), at({}, [card('a')])]).toEqual(Array(2).fill({ cardId: null, waiting: [{ reason: 'board_unavailable' }] }));
  expect([at({ connection: 'offline' }), at({ connection: 'version_mismatch' })].map((d) => d.waiting)).toEqual([[{ reason: 'offline' }], [{ reason: 'version_mismatch' }]]);
  expect(at({ settings: { level: 0 } })).toEqual({ cardId: null, waiting: [] });
});

it.each([
  ['08:00', '18:00', ['08:00', '17:59'], ['07:59', '18:00', '00:00']],
  ['22:00', '06:00', ['22:00', '23:59', '00:00', '05:59'], ['06:00', '21:59']],
])('giờ chạy %s – %s', (from, to, inside, outside) => {
  const at = (clock: string) => decideTake(now({ clock, settings: { hours: { from, to } } }), [card('a')]);
  for (const clock of inside) expect(at(clock), clock).toEqual(TAKEN);
  for (const clock of outside) expect(at(clock), clock).toEqual({ cardId: null, waiting: [{ reason: 'outside_hours' }] });
});

it.each<[Partial<TakeCard>, string]>([
  [{ projectTrusted: false }, 'project_untrusted'], [{ workflowTrusted: false }, 'workflow_untrusted'], [{ agentReady: false }, 'agent_not_ready'],
])('thẻ trên cùng bị chặn (%o) → không nhảy qua nó trong cùng project; project khác vẫn lấy được', (over, reason) => {
  const cards = [card('x', over), card('y', { position: 2 })];
  expect(decideTake(now(), cards)).toEqual({ cardId: null, waiting: [{ reason }] });
  expect(decideTake(now(), [...cards, card('a', { projectId: 'p2', position: 9 })])).toEqual(TAKEN);
});

it('R11: thẻ "Cần nhận lại" ở trên cùng → bỏ qua, xét thẻ dưới; chỉ còn thẻ như vậy thì nói rõ có mấy thẻ', () => {
  const stale = card('x', { accept: 'stale', workflowTrusted: false });
  expect(decideTake(now(), [stale, card('a', { position: 2 })])).toEqual(TAKEN);
  expect(decideTake(now(), [stale, card('b', { position: 2, agentReady: false }), card('c', { position: 3 })])).toEqual({ cardId: null, waiting: [{ reason: 'agent_not_ready' }] });
  expect(decideTake(now(), [stale, card('y', { projectId: 'p2', accept: 'stale' })])).toEqual({ cardId: null, waiting: [{ reason: 'needs_accept', value: 2 }] });
  expect(decideTake(now({ connection: 'offline' }), [stale]).waiting.map((w) => w.reason)).toEqual(['offline', 'needs_accept']);
  expect(decideTake(now({ settings: { level: 0 } }), [stale]).waiting).toEqual([]);
});

it('AC-17-37: thẻ bị bỏ qua ở trên cùng → xét thẻ dưới; không còn thẻ nào lấy được thì nói có mấy thẻ bị từ chối', () => {
  const refused = card('x', { accept: 'refused' });
  expect(decideTake(now(), [refused, card('a', { position: 2 })])).toEqual(TAKEN);
  expect(decideTake(now(), [refused]).waiting).toEqual([{ reason: 'card_refused', value: 1 }]);
  expect(decideTake(now(), [refused, card('y', { accept: 'stale' }), card('z', { projectId: 'p2', accept: 'refused' })]).waiting).toEqual([{ reason: 'needs_accept', value: 1 }, { reason: 'card_refused', value: 2 }]);
  expect(decideTake(now(), [refused, card('b', { position: 2, agentReady: false })]).waiting).toEqual([{ reason: 'card_refused', value: 1 }, { reason: 'agent_not_ready' }]);
});

it.each(['fix_running', 'pr_unreadable'] as const)('AC-17-42, AC-17-44: lần sửa phải đợi PR (%s) → nêu lý do, project khác vẫn chạy', (pr) => {
  const waiting = card('x', { pr });
  expect(decideTake(now(), [waiting])).toEqual({ cardId: null, waiting: [{ reason: pr }] });
  expect(decideTake(now(), [waiting, card('a', { projectId: 'p2', position: 2 })])).toEqual(TAKEN);
});

it('R14: nhiều điều kiện cùng sai → nêu đủ, mỗi lý do một lần, đúng thứ tự hiện và đúng dạng của `board.status`', () => {
  const off = { projectTrusted: false, workflowTrusted: false, agentReady: false };
  const all = now({
    connection: 'offline', clock: '07:00', sessions: 1, approvals: 3, failedStreak: 2, tokensToday: 10_000_000, settings: { paused: true, hours: { from: '08:00', to: '18:00' } },
  });
  const { cardId, waiting } = decideTake(all, [card('a', { ...off, pr: 'fix_running' }), card('b', { ...off, projectId: 'p2', pr: 'pr_unreadable' })]);
  expect(cardId).toBeNull();
  expect(waiting.map((w) => w.reason)).toEqual(WAIT_REASONS.filter((r) => !['needs_accept', 'version_mismatch', 'board_unavailable', 'card_refused'].includes(r)));
  expect(BoardStatusSchema.shape.waiting.safeParse(waiting).success).toBe(true);
});

it('máy đang bận mà còn thẻ lấy được → chỉ nêu lý do của máy, không nêu lý do của thẻ bị chặn ở project khác', () => {
  const cards = [card('x', { projectTrusted: false }), card('a', { projectId: 'p2' })];
  expect(decideTake(now({ sessions: 1 }), cards).waiting).toEqual([{ reason: 'sessions_full', value: 1 }]);
});
