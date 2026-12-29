// T-17-01: hình dạng thẻ và sprint, token theo cỡ (R6), chuỗi băm (R11), yêu cầu đưa cho agent (R16, R22, R23b).
import { describe, expect, it } from 'vitest';
import { BoardSnapshotSchema, CARD_BLOCK_CODES, CardSchema, ENGINE_COMMANDS, PrUrlInputSchema, PrUrlSchema, SESSION_FAIL_REASONS, STATION_COMMANDS, SprintSchema, cardAgentRequest, cardHashInput, cardTokens, type Card } from '../../src/index.ts';
import { BINH, PR, card, id } from './fixtures.ts';

const rework = [{ reason: 'Thiếu test', prUrl: PR }, { reason: 'Sai múi giờ', prUrl: `${PR}0` }];

describe('CardSchema, SprintSchema', () => {
  it('nhận thẻ mẫu và thẻ backlog còn trống; từ chối khoá lạ và điều kiện xong nhiều dòng', () => {
    expect(CardSchema.safeParse(card({ rework, blocked: { reason: 'test đỏ' }, prUrl: PR })).success).toBe(true);
    expect(CardSchema.safeParse(card({ state: 'backlog', request: '', criteria: [], size: null, assigneeId: null, sprintId: null })).success).toBe(true);
    expect(CardSchema.safeParse({ ...card(), claimToken: 'x' }).success).toBe(false);
    expect(CardSchema.safeParse(card({ criteria: ['a\nb'] })).success).toBe(false);
  });

  it('R20: mã bị chặn gồm mọi lý do session lỗi, người dùng huỷ, và tin không gửi được; trạm vẫn nhận chữ khác', () => {
    expect(CARD_BLOCK_CODES).toEqual([...SESSION_FAIL_REASONS, 'cancelled', 'report_invalid']);
    const blocked = (reason: string) => CardSchema.safeParse(card({ blocked: { reason } })).success;
    expect([...CARD_BLOCK_CODES, 'mã của bản sau'].every(blocked)).toBe(true);
  });

  it('link PR: lúc đọc nhận http(s), lúc ghi chỉ https; cả hai không nhận tên hay mật khẩu', () => {
    const http = 'http://git.local:3000/a/b/pulls/1';
    const https = [PR, 'https://git.local:3000/a/b/pulls/1'];
    const bad = ['javascript:alert(1)', 'file:///c:/x', 'https://an:matkhau@github.com/a/b/pull/1', 'http://an:matkhau@git.local/a', 'github.com/a/b'];
    const valid = (schema: typeof PrUrlSchema) => [http, ...https, ...bad].filter((u) => schema.safeParse(u).success);
    expect(valid(PrUrlSchema)).toEqual([http, ...https]);
    expect(valid(PrUrlInputSchema)).toEqual(https);
  });

  it('thẻ đã lưu link http → vẫn đọc được cả bảng, trạm và app đều không nhận link đó lúc ghi', () => {
    const prUrl = 'http://git.local/a/b/pulls/1';
    const old = card({ state: 'review', prUrl, rework: [{ reason: 'Thiếu test', prUrl }] });
    const board = { epoch: id(9), seq: 1, project: { id: id(11), key: 'WS', name: 'web', repoUrl: null }, members: [], sprints: [], cards: [{ card: old, claim: null }] };
    expect(BoardSnapshotSchema.parse(board).cards[0]?.card).toEqual(old);
    const submit = { cardId: old.id, claimToken: id(5), branch: null, commit: null, checks: null };
    const write = (url: string) => [
      STATION_COMMANDS['card.submit'].safeParse({ ...submit, prUrl: url }).success, ENGINE_COMMANDS['board.card.setPrLink'].input.safeParse({ projectId: old.projectId, cardId: old.id, prUrl: url }).success,
    ];
    expect([write(prUrl), write(PR)]).toEqual([[false, false], [true, true]]);
  });

  it('sprint: ngày kết thúc không trước ngày bắt đầu', () => {
    const sprint = { id: id(1), projectId: id(2), name: 'Sprint 3', goal: '', state: 'open', startsOn: '2027-01-04', endsOn: '2027-01-15' };
    const ok = (endsOn: string) => SprintSchema.safeParse({ ...sprint, endsOn }).success;
    expect(['2027-01-15', '2027-01-04', '2027-01-03', '2027-02-30'].map(ok)).toEqual([true, true, false, false]);
  });
});

it('AC-17-22: S 500 000, M 2 000 000 token; trần app thấp hơn thì lấy trần app; L không chạy', () => {
  expect([cardTokens('S', 2_000_000), cardTokens('M', 10_000_000), cardTokens('L', 10_000_000)]).toEqual([500_000, 2_000_000, null]);
  expect([cardTokens('S', 300_000), cardTokens('M', 1_000_000)]).toEqual([300_000, 1_000_000]);
});

describe('cardHashInput (R11)', () => {
  const base = cardHashInput(card());

  it.each<[string, Partial<Card>, Partial<Card>?]>([
    ['yêu cầu', { request: 'Khác' }],
    ['điều kiện xong', { criteria: ['Khác'] }],
    ['workflow', { workflow: 'refactor' }],
    ['cỡ', { size: 'M' }],
    ['lý do cần sửa', { rework }],
    ['link PR của lần cần sửa', { rework: [{ reason: 'Thiếu test', prUrl: `${PR}0` }] }, { rework: [{ reason: 'Thiếu test', prUrl: PR }] }],
  ])('đổi khi %s đổi', (_, over, from) => {
    expect(cardHashInput(card(over))).not.toBe(from ? cardHashInput(card(from)) : base);
  });

  it('không đổi khi chỉ đổi thứ tự, số bản (bình luận), tiêu đề, người phụ trách, trạng thái', () => {
    expect(cardHashInput(card({ position: 9, rev: 7, updatedAt: 99, title: 'Khác', assigneeId: BINH, state: 'doing' }))).toBe(base);
  });

  it('hai điều kiện và một điều kiện chứa dấu ngăn vẫn ra chuỗi khác', () => {
    expect(cardHashInput(card({ criteria: ['a', 'b'] }))).not.toBe(cardHashInput(card({ criteria: ['a","b'] })));
  });
});

describe('cardAgentRequest', () => {
  it('R16: gồm yêu cầu nguyên văn và điều kiện xong, không có tiêu đề thẻ', () => {
    expect(cardAgentRequest(card({ criteria: ['Một', 'Hai'] }))).toBe('Thêm ô lọc theo ngày.\n\nDone when:\n- Một\n- Hai');
  });

  it('R22: có mọi lý do cần sửa theo thứ tự; R23b: link PR trước chỉ có khi làm lại từ base', () => {
    const forked = cardAgentRequest(card({ rework }));
    expect(forked).toMatch(/- Thiếu test\n- Sai múi giờ$/);
    expect(forked).not.toContain(PR);
    expect(cardAgentRequest(card({ rework }), { fromBase: true })).toBe(`${forked}\n\nPrevious pull request, not included in this branch:\n${PR}0`);
    expect(cardAgentRequest(card(), { fromBase: true })).toBe(cardAgentRequest(card()));
  });
});
