// T-17-01: luật chuyển thẻ (F17 R5, R9). Bảng mong đợi viết lại từ spec, không lấy từ `CARD_MOVES`.
import { describe, expect, it } from 'vitest';
import { CARD_STATES, MAX_REQUEST_CHARS, cardAgentRequest, checkMove, readyGaps, type Card, type CardState, type MoveFacts } from '../../src/index.ts';
import { AN, BINH, PR, card } from './fixtures.ts';

const ALL: MoveFacts = { hasOpenSprint: true, accepted: true, claimFree: true, holdsClaim: true, prUrl: PR, reason: 'lý do', confirmed: true };
const refusal = (c: Card, to: CardState, who: string, facts: MoveFacts): string => {
  const r = checkMove(c, to, who, facts);
  return 'refusal' in r ? r.refusal : 'ok';
};

/** [từ, sang] → kết quả khi người phụ trách làm / người khác làm, mọi điều kiện khác đều đạt. */
const TABLE: Record<string, [assignee: string, other: string]> = {
  'backlog>ready': ['ok', 'ok'],
  'ready>doing': ['ok', 'not_assignee'],
  'doing>review': ['ok', 'not_assignee'],
  'doing>ready': ['ok', 'not_assignee'],
  'review>done': ['assignee_not_allowed', 'ok'],
  'review>ready': ['assignee_not_allowed', 'ok'],
  ...Object.fromEntries(['backlog', 'ready', 'doing', 'review'].map((from) => [`${from}>cancelled`, ['ok', 'ok']])),
};
const PAIRS = CARD_STATES.flatMap((from) => CARD_STATES.map((to) => [from, to] as const));

describe('checkMove: bảng R9', () => {
  it.each(PAIRS)('%s → %s: đúng người mới chuyển được', (from, to) => {
    const [assignee, other] = TABLE[`${from}>${to}`] ?? ['not_allowed', 'not_allowed'];
    const c = card({ state: from });
    expect(refusal(c, to, AN, ALL)).toBe(assignee);
    expect(refusal(c, to, BINH, ALL)).toBe(other);
  });

  it('AC-17-12: người phụ trách không tự xác nhận xong (bảng trên); thẻ không có người phụ trách thì không ai review được', () => {
    expect(refusal(card({ state: 'review', assigneeId: null }), 'done', BINH, ALL)).toBe('assignee_not_allowed');
  });

  it('R26: người khác trả lại được thẻ khi máy giữ mất liên lạc, nhưng không đưa sang "Chờ review" được', () => {
    const c = card({ state: 'doing' });
    expect(refusal(c, 'ready', BINH, { reason: 'máy tắt', lostContact: true })).toBe('ok');
    expect(refusal(c, 'review', BINH, { ...ALL, lostContact: true })).toBe('not_assignee');
  });
});

describe('checkMove: điều kiện', () => {
  it.each<[CardState, CardState, string, keyof MoveFacts, string]>([
    ['backlog', 'ready', AN, 'hasOpenSprint', 'not_ready'],
    ['ready', 'doing', AN, 'hasOpenSprint', 'not_ready'],
    ['ready', 'doing', AN, 'accepted', 'not_accepted'],
    ['ready', 'doing', AN, 'claimFree', 'claimed'],
    ['doing', 'review', AN, 'holdsClaim', 'claim_expired'],
    ['doing', 'review', AN, 'prUrl', 'pr_required'],
    ['doing', 'ready', AN, 'reason', 'reason_required'],
    ['review', 'ready', BINH, 'reason', 'reason_required'],
    ['review', 'done', BINH, 'confirmed', 'confirm_required'],
    ['doing', 'cancelled', BINH, 'confirmed', 'confirm_required'],
  ])('%s → %s thiếu %s', (from, to, who, missing, expected) => {
    const { [missing]: _, ...facts } = ALL;
    expect(refusal(card({ state: from }), to, who, facts)).toBe(expected);
  });

  it('lý do chỉ có khoảng trắng coi như không ghi', () => {
    expect(refusal(card({ state: 'review' }), 'ready', BINH, { reason: ' \n ' })).toBe('reason_required');
  });

  it('R19: việc tự làm không cần nhận trước, việc của agent thì cần', () => {
    expect(refusal(card({ mode: 'self' }), 'doing', AN, { hasOpenSprint: true, claimFree: true })).toBe('ok');
    expect(refusal(card({ mode: 'agent' }), 'doing', AN, { hasOpenSprint: true, claimFree: true })).toBe('not_accepted');
  });

  it('AC-17-22: cỡ L không sang được "Sẵn sàng"; đổi sang L khi đang "Sẵn sàng" thì không bắt đầu được', () => {
    const tooLarge = { ok: false, refusal: 'not_ready', gaps: ['size_too_large'] };
    expect(checkMove(card({ state: 'backlog', size: 'L' }), 'ready', AN, ALL)).toEqual(tooLarge);
    expect(checkMove(card({ size: 'L' }), 'doing', AN, ALL)).toEqual(tooLarge);
  });
});

describe('readyGaps (R5)', () => {
  it('thẻ đủ mục thì rỗng; thẻ trống thì báo đủ mọi mục một lần', () => {
    expect(readyGaps(card(), true)).toEqual([]);
    const empty = card({ request: '  ', criteria: [], assigneeId: null, size: null });
    expect(readyGaps(empty, false)).toEqual(['request', 'criteria', 'assignee', 'size', 'sprint']);
  });

  it('yêu cầu đưa cho agent dài quá trần của session → too_long; việc tự làm thì không tính', () => {
    const room = MAX_REQUEST_CHARS - '\n\nDone when:\n- x'.length;
    expect(readyGaps(card({ request: 'a'.repeat(room), criteria: ['x'] }), true)).toEqual([]);
    expect(readyGaps(card({ request: 'a'.repeat(room + 1), criteria: ['x'] }), true)).toEqual(['too_long']);
    expect(readyGaps(card({ request: 'a'.repeat(room + 1), mode: 'self' }), true)).toEqual([]);
    // Trần tính chung cả lý do cần sửa và link PR trước.
    const redo = { criteria: ['x'], rework: [{ reason: 'Thiếu test', prUrl: PR }] };
    const left = MAX_REQUEST_CHARS - cardAgentRequest(card({ ...redo, request: '' }), { fromBase: true }).length;
    expect([left, left + 1].map((n) => readyGaps(card({ ...redo, request: 'a'.repeat(n) }), true))).toEqual([[], ['too_long']]);
  });
});
