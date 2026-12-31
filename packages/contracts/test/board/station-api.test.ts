// T-17-02: giao thức app ⇄ trạm (F17 R25, R27, R28, R33).
import { describe, expect, it } from 'vitest';
import {
  BOARD_ERROR_REASONS, BoardSnapshotSchema, CardLogQuerySchema, DeviceKeySchema, InviteCodeSchema, RepoUrlSchema, STATION_COMMANDS, STATION_PATHS, STATION_PROTOCOL, StationHelloSchema,
  StationReplySchema, StationRequestSchema, outdatedSide, type StationCommandName,
} from '../../src/index.ts';
import { AN, PR, card, id } from './fixtures.ts';

const ok = (name: StationCommandName, input: unknown): boolean => STATION_COMMANDS[name].safeParse(input).success;
const c = { cardId: id(10) };

describe('hello (R33)', () => {
  it('nói rõ bên cần cập nhật', () => {
    expect([outdatedSide(STATION_PROTOCOL), outdatedSide(STATION_PROTOCOL + 1), outdatedSide(1, 2)]).toEqual([null, 'app', 'station']);
  });

  it('đọc được cả khi trạm bản mới có thêm trường', () => {
    expect(StationHelloSchema.parse({ protocol: 9, name: 'Trạm', version: '2.0.0', moi: true })).toEqual({ protocol: 9, name: 'Trạm', version: '2.0.0' });
  });
});

describe('STATION_PATHS.cardLog (T-17-68)', () => {
  it('không truyền số thì đường dẫn như cũ; truyền thì kèm tham số, kể cả 0', () => {
    expect([STATION_PATHS.cardLog('c1'), STATION_PATHS.cardLog('c1', 0), STATION_PATHS.cardLog('c1', 42)])
      .toEqual(['/v1/cards/c1/log', '/v1/cards/c1/log?historyAfter=0', '/v1/cards/c1/log?historyAfter=42']);
  });

  it('số sai thì app không dựng được đường dẫn', () => {
    for (const bad of [-1, 1.5, Number.NaN, Infinity, 2 ** 53]) expect(() => STATION_PATHS.cardLog('c1', bad), String(bad)).toThrow();
  });

  it('trạm đọc lại đúng số app gửi; chữ sai dạng thì từ chối', () => {
    const read = (path: string) => {
      const [, value] = path.split('?historyAfter=');
      return CardLogQuerySchema.safeParse(value === undefined ? {} : { historyAfter: value });
    };
    expect([undefined, 0, 42].map((n) => read(STATION_PATHS.cardLog('c1', n)).data)).toEqual([{}, { historyAfter: 0 }, { historyAfter: 42 }]);
    for (const bad of ['', '-1', '1.5', '1e3', '0x10', 'NaN', ' 1', '9007199254740992']) expect(read(`/log?historyAfter=${bad}`).success, bad).toBe(false);
  });
});

describe('STATION_COMMANDS', () => {
  it('R28: lệnh sửa thẻ bắt buộc có số bản; INV-24: báo tiến độ và nộp PR bắt buộc có mã giữ', () => {
    const progress = { step: 'test', waitingApproval: false, branch: null, commit: null, checks: null, blocked: null };
    const submit = { branch: 'aidev/an/ws-12', commit: 'a'.repeat(40), checks: 'passed', prUrl: PR };
    expect([ok('card.claim', { ...c, expectedRev: 1 }), ok('card.claim', c)]).toEqual([true, false]);
    expect([ok('card.review', { ...c, expectedRev: 1, rework: null }), ok('card.review', { ...c, rework: null })]).toEqual([true, false]);
    expect([ok('card.progress', { ...c, ...progress, claimToken: id(5) }), ok('card.progress', { ...c, ...progress })]).toEqual([true, false]);
    expect([ok('card.submit', { ...c, ...submit, claimToken: id(5) }), ok('card.submit', { ...c, ...submit })]).toEqual([true, false]);
  });

  it('trả lại bằng đúng một trong hai: mã giữ hoặc số bản', () => {
    const release = { ...c, reason: 'máy tắt' };
    expect(ok('card.release', { ...release, claimToken: id(5) })).toBe(true);
    expect(ok('card.release', { ...release, expectedRev: 2 })).toBe(true);
    expect(ok('card.release', release)).toBe(false);
    expect(ok('card.release', { ...release, claimToken: id(5), expectedRev: 2 })).toBe(false);
  });

  it('card.move không đi vòng qua lệnh riêng của các chuyển khác', () => {
    expect(['ready', 'cancelled', 'doing', 'review', 'done', 'backlog'].filter((to) => ok('card.move', { ...c, expectedRev: 1, to }))).toEqual(['ready', 'cancelled']);
  });

  it('R22: "Cần sửa" phải có lý do', () => {
    expect(ok('card.review', { ...c, expectedRev: 1, rework: '  ' })).toBe(false);
  });

  it('R8: đưa thẻ sang sprint sau thì phải kèm sprint sau', () => {
    const next = { name: 'Sprint 4', goal: '', startsOn: '2027-01-18', endsOn: '2027-01-29' };
    const close = { sprintId: id(12), toBacklog: [id(1)], toNext: [id(2), id(3)] };
    expect([ok('sprint.close', { ...close, next }), ok('sprint.close', { ...close, next: null })]).toEqual([true, false]);
    expect(ok('sprint.close', { ...close, toNext: [], next: null })).toBe(true);
    expect(ok('sprint.open', { projectId: id(11), sprint: { ...next, endsOn: '2027-01-01' } })).toBe(false);
  });

  it('vỏ lệnh từ chối tên lạ', () => {
    expect(StationRequestSchema.safeParse({ commandId: id(1), name: 'card.claim', input: {} }).success).toBe(true);
    expect(StationRequestSchema.safeParse({ commandId: id(1), name: 'card.delete', input: {} }).success).toBe(false);
  });
});

describe('dữ liệu', () => {
  it('địa chỉ repo không được kèm thông tin đăng nhập', () => {
    const good = ['https://github.com/a/b.git', 'git@github.com:a/b.git', 'ssh://git@host:22/a/b'];
    const bad = ['https://token@github.com/a/b', 'https://an:pw@github.com/a/b', 'ssh://an:pw@host/a/b', 'ssh://an@host/a/b', 'an@host:a/b', 'git:pw@host:a/b', 'https://git@github.com/a/b'];
    expect([...good, ...bad].filter((u) => RepoUrlSchema.safeParse(u).success)).toEqual(good);
  });

  it('khoá máy có tiền tố aidst_ để bộ che secret nhận ra', () => {
    const hex = 'ab'.repeat(32);
    expect([`aidst_${hex}`, hex, `aidst_${hex}0`].map((k) => DeviceKeySchema.safeParse(k).success)).toEqual([true, false, false]);
  });

  it('mã mời gõ chữ thường vẫn nhận; thiếu ký tự hoặc có ký tự dễ nhầm thì không', () => {
    expect(InviteCodeSchema.parse(` ${'a1'.repeat(13)} `)).toBe('A1'.repeat(13));
    expect([InviteCodeSchema.safeParse('A'.repeat(25)).success, InviteCodeSchema.safeParse('I'.repeat(26)).success]).toEqual([false, false]);
  });

  it('ảnh chụp bảng và trả lời lệnh giữ thẻ', () => {
    const claim = {
      memberId: AN, deviceId: id(3), claimedAt: 1, lastSeenAt: 2, lost: false, step: null, waitingApproval: false, branch: null, commit: null, checks: null,
    };
    const board = {
      epoch: id(9), seq: 4, project: { id: id(11), key: 'WS', name: 'web-shop', repoUrl: null },
      members: [{ id: AN, name: 'An', devices: [{ id: id(3), name: 'Máy bàn' }] }], sprints: [], cards: [{ card: card({ state: 'doing' }), claim }],
    };
    expect(BoardSnapshotSchema.safeParse(board).success).toBe(true);
    expect(StationReplySchema.safeParse({ ok: true, seq: 5, card: card(), claimToken: id(5) }).success).toBe(true);
    expect(StationReplySchema.safeParse({ ok: false, error: { code: 'card_changed', card: card({ rev: 3 }) } }).success).toBe(true);
    expect(StationReplySchema.safeParse({ ok: false, error: { code: 'limit_reached' } }).success).toBe(true);
    expect(BOARD_ERROR_REASONS).toEqual(expect.arrayContaining(['limit_reached', 'board_too_large']));
  });
});
