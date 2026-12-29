// AC-17-04, AC-17-11, AC-17-12, AC-17-28 (phần trạm); F17 R15, R18 tới R22, R26, R27; INV-24.
import { BoardCardSchema, type BoardCard, type CardDraft } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { readBoardCard } from '../../src/store/claims.ts';
import { AN, BINH, station } from './station.ts';

const MINUTE = 60_000;
const PR = 'https://git.example.com/nhom/web-shop/pull/12';
const COMMIT = 'a'.repeat(40);
const IDLE = { step: null, waitingApproval: false, branch: null, commit: null, checks: null, blocked: null };
const SUBMIT = { branch: 'aidev/ws-1', commit: COMMIT, checks: 'passed', prUrl: PR };

/** Thẻ của An ở "Sẵn sàng", sprint đang mở. */
function ready(over: Partial<CardDraft> = {}) {
  const s = station();
  s.openSprint();
  const cardId = s.newCard(over).id;
  s.ok(AN, 'card.move', { cardId, expectedRev: 1, to: 'ready' });
  const rev = () => s.card(cardId).rev;
  const board = () => BoardCardSchema.parse(readBoardCard(s.db, cardId, s.clock.now)) satisfies BoardCard;
  const claim = () => s.ok(AN, 'card.claim', { cardId, expectedRev: rev() }).claimToken as string;
  return { ...s, cardId, rev, board, claim };
}
function submitted() {
  const s = ready();
  const claimToken = s.claim();
  s.ok(AN, 'card.submit', { cardId: s.cardId, claimToken, ...SUBMIT });
  return { ...s, claimToken };
}

describe('giữ thẻ', () => {
  it('AC-17-04 (INV-24): hai máy cùng xin từ cùng một bản → một máy được, máy kia nhận lỗi đã có người giữ', () => {
    const s = ready();
    const otherDevice = { ...AN, deviceId: BINH.deviceId };
    const input = { cardId: s.cardId, expectedRev: s.rev() };
    const reply = s.ok(AN, 'card.claim', input);
    expect(s.refused(otherDevice, 'card.claim', input)).toEqual({ code: 'move_refused', refusal: 'claimed' });
    expect(reply.card?.state).toBe('doing');
    expect(s.board().claim).toEqual({
      step: null, waitingApproval: false, branch: null, commit: null, checks: null, ...AN, claimedAt: 1_000, lastSeenAt: 1_000, lost: false,
    });
    expect(JSON.stringify(s.board())).not.toContain(reply.claimToken);
    expect(s.db.prepare('SELECT COUNT(*) AS n FROM claims').get()).toEqual({ n: 1 });
  });

  it('chỉ người phụ trách xin được, ở đúng số bản, và thẻ vẫn đủ mục', () => {
    const s = ready();
    expect(s.refused(BINH, 'card.claim', { cardId: s.cardId, expectedRev: s.rev() }).refusal).toBe('not_assignee');
    expect(s.refused(AN, 'card.claim', { cardId: s.cardId, expectedRev: 1 }).code).toBe('card_changed');
    s.db.prepare("UPDATE cards SET size = 'L'").run();
    expect(s.refused(AN, 'card.claim', { cardId: s.cardId, expectedRev: s.rev() })).toMatchObject({ refusal: 'not_ready', gaps: ['size_too_large'] });
    expect(s.board()).toMatchObject({ card: { state: 'ready' }, claim: null });
  });
});

describe('tiến độ và kết quả', () => {
  it('R18: báo bước → người khác thấy bước, số bản không đổi; báo lại y hệt → không thêm dòng lịch sử, chỉ ghi lần báo cuối', () => {
    const s = ready();
    const claimToken = s.claim();
    const [rev, before] = [s.rev(), s.log(s.cardId).history.length];
    const input = { ...IDLE, cardId: s.cardId, claimToken, step: 'test', waitingApproval: true };
    s.ok(AN, 'card.progress', input);
    s.clock.now = 9_000;
    s.ok(AN, 'card.progress', input);
    expect(s.board().claim).toMatchObject({ step: 'test', waitingApproval: true, claimedAt: 1_000, lastSeenAt: 9_000 });
    expect(s.rev()).toBe(rev);
    expect(s.log(s.cardId).history.slice(before)).toMatchObject([{ action: 'card.progress', fields: ['step', 'waitingApproval'] }]);
  });

  it('R20: bị chặn → thẻ ở lại "Đang làm" kèm lý do; hết chặn thì tắt cờ', () => {
    const s = ready();
    const input = { ...IDLE, cardId: s.cardId, claimToken: s.claim() };
    s.ok(AN, 'card.progress', { ...input, step: 'test', blocked: 'Test trượt' });
    expect(s.card(s.cardId)).toMatchObject({ state: 'doing', blocked: { reason: 'Test trượt' } });
    expect(s.log(s.cardId).history.at(-1)).toMatchObject({ fields: ['step', 'blocked'], reason: 'Test trượt' });
    s.ok(AN, 'card.progress', { ...input, step: 'test' });
    expect(s.card(s.cardId).blocked).toBeNull();
  });

  it('R19: gửi PR → "Chờ review" kèm link, nhánh, commit, kết quả check; để lâu cũng không tính là mất liên lạc', () => {
    const s = ready();
    const claimToken = s.claim();
    s.ok(AN, 'card.progress', { ...IDLE, cardId: s.cardId, claimToken, waitingApproval: true, blocked: 'Chờ gh' });
    s.ok(AN, 'card.submit', { cardId: s.cardId, claimToken, ...SUBMIT });
    s.clock.now += 24 * 60 * MINUTE;
    expect(s.board()).toMatchObject({
      card: { state: 'review', prUrl: PR, blocked: null },
      claim: { branch: 'aidev/ws-1', commit: COMMIT, checks: 'passed', waitingApproval: false, lost: false },
    });
  });
});

describe('trả lại', () => {
  it('máy đang giữ trả lại kèm lý do → "Sẵn sàng", không ai giữ, máy khác giữ được', () => {
    const s = ready();
    const claimToken = s.claim();
    s.ok(AN, 'card.release', { cardId: s.cardId, claimToken, reason: 'Không tạo được session' });
    expect(s.board()).toMatchObject({ card: { state: 'ready' }, claim: null });
    expect(s.log(s.cardId).history.at(-1)).toMatchObject({ action: 'card.release', reason: 'Không tạo được session', moved: { from: 'doing', to: 'ready' } });
    expect(s.claim()).not.toBe(claimToken);
  });

  it('AC-17-28: im lặng đúng 30 phút → bình thường, người khác chưa trả lại được; quá 30 phút → "mất liên lạc", thẻ vẫn của máy đó tới khi có người bấm', () => {
    const s = ready();
    const claimToken = s.claim();
    const release = () => ({ cardId: s.cardId, expectedRev: s.rev(), reason: 'Máy An tắt' });
    for (const minutes of [29, 30]) {
      s.clock.now = 1_000 + minutes * MINUTE;
      expect(s.board().claim?.lost, `${minutes} phút`).toBe(false);
      expect(s.refused(BINH, 'card.release', release()).refusal).toBe('not_assignee');
    }
    s.clock.now += 1;
    expect(s.board()).toMatchObject({ card: { state: 'doing' }, claim: { ...AN, lost: true } });
    s.ok(BINH, 'card.release', release());
    expect(s.board()).toMatchObject({ card: { state: 'ready' }, claim: null });
    expect(s.refused(AN, 'card.progress', { ...IDLE, cardId: s.cardId, claimToken }).code).toBe('claim_expired');
  });

  it('R26: chỉ cần máy còn nối tới trạm thì chưa mất liên lạc; người phụ trách trả lại được từ máy khác', () => {
    const s = ready();
    s.claim();
    s.clock.now += 40 * MINUTE;
    s.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(s.clock.now - MINUTE, AN.deviceId);
    expect(s.board().claim?.lost).toBe(false);
    s.ok({ ...AN, deviceId: BINH.deviceId }, 'card.release', { cardId: s.cardId, expectedRev: s.rev(), reason: 'Đổi máy' });
    expect(s.board().claim).toBeNull();
  });
});

describe('AC-17-11 (INV-24): kết quả từ mã giữ cũ', () => {
  it('thành bình luận, gửi lại không ghi hai lần, thẻ và máy đang giữ mới không đổi', () => {
    const s = ready();
    const old = s.claim();
    s.ok(AN, 'card.release', { cardId: s.cardId, expectedRev: s.rev(), reason: 'Đổi máy' });
    s.claim();
    const before = s.board();
    const stale = { cardId: s.cardId, claimToken: old };
    for (let i = 0; i < 2; i++) expect(s.refused(AN, 'card.submit', { ...stale, ...SUBMIT })).toEqual({ code: 'claim_expired' });
    s.refused(AN, 'card.progress', { ...stale, ...IDLE, step: 'test' });
    s.refused(AN, 'card.progress', { ...stale, ...IDLE, blocked: 'Test trượt' });
    s.refused(AN, 'card.release', { ...stale, reason: 'Máy tắt' });
    expect(s.board()).toEqual(before);
    const { comments, history } = s.log(s.cardId);
    expect(comments.map((c) => [c.text, c.memberId, c.fromStaleClaim])).toEqual(
      [`${PR}\naidev/ws-1\n${COMMIT}`, 'Test trượt', 'Máy tắt'].map((text) => [text, AN.memberId, true]),
    );
    expect(history.filter((h) => h.action === 'card.comment')).toHaveLength(3);
  });

  it('mã giữ của máy khác không dùng được; huỷ thẻ thì mã giữ hết hiệu lực', () => {
    const s = ready();
    const claimToken = s.claim();
    expect(s.refused(BINH, 'card.submit', { cardId: s.cardId, claimToken, ...SUBMIT }).code).toBe('claim_expired');
    expect(s.card(s.cardId).state).toBe('doing');
    s.ok(BINH, 'card.move', { cardId: s.cardId, expectedRev: s.rev(), to: 'cancelled' });
    expect(s.board().claim).toBeNull();
    expect(s.refused(AN, 'card.submit', { cardId: s.cardId, claimToken, ...SUBMIT }).code).toBe('claim_expired');
    expect(s.card(s.cardId).state).toBe('cancelled');
  });
});

describe('review', () => {
  it('AC-17-12: người phụ trách tự xác nhận xong hay báo cần sửa → từ chối; người khác xác nhận → "Xong"', () => {
    const s = submitted();
    const review = (rework: string | null) => ({ cardId: s.cardId, expectedRev: s.rev(), rework });
    for (const rework of [null, 'Sửa lại']) expect(s.refused(AN, 'card.review', review(rework)).refusal).toBe('assignee_not_allowed');
    s.ok(BINH, 'card.review', review(null));
    expect(s.board()).toMatchObject({ card: { state: 'done', prUrl: PR }, claim: null });
  });

  it('R22: "Cần sửa" → "Sẵn sàng", lý do và PR đã review nằm trong phần sửa, mã giữ cũ hết hiệu lực', () => {
    const s = submitted();
    s.ok(BINH, 'card.review', { cardId: s.cardId, expectedRev: s.rev(), rework: 'Thiếu test' });
    expect(s.board()).toMatchObject({ card: { state: 'ready', rework: [{ reason: 'Thiếu test', prUrl: PR }] }, claim: null });
    expect(s.log(s.cardId).history.at(-1)).toMatchObject({ ...BINH, action: 'card.review', fields: expect.arrayContaining(['rework']), reason: 'Thiếu test' });
    const next = s.claim();
    s.ok(AN, 'card.submit', { cardId: s.cardId, claimToken: next, ...SUBMIT, prUrl: `${PR}3` });
    s.ok(BINH, 'card.review', { cardId: s.cardId, expectedRev: s.rev(), rework: 'Sai tên cột' });
    expect(s.card(s.cardId)).toMatchObject({ prUrl: `${PR}3`, rework: [{ reason: 'Thiếu test', prUrl: PR }, { reason: 'Sai tên cột', prUrl: `${PR}3` }] });
  });

  it('đã "Cần sửa" 50 lần → từ chối thêm, vẫn xác nhận xong được', () => {
    const s = submitted();
    s.db.prepare('UPDATE cards SET rework_json = ?').run(JSON.stringify(Array(50).fill({ reason: 'x', prUrl: PR })));
    expect(s.refused(BINH, 'card.review', { cardId: s.cardId, expectedRev: s.rev(), rework: 'x' }).code).toBe('too_large');
    s.ok(BINH, 'card.review', { cardId: s.cardId, expectedRev: s.rev(), rework: null });
  });

  it('không mượn lệnh này để đi đường của lệnh kia: trả lại thẻ chờ review, hay "Cần sửa" thẻ đang làm', () => {
    const s = submitted();
    expect(s.refused(BINH, 'card.release', { cardId: s.cardId, expectedRev: s.rev(), reason: 'x' }).refusal).toBe('not_allowed');
    const t = ready();
    t.claim();
    expect(t.refused(AN, 'card.review', { cardId: t.cardId, expectedRev: t.rev(), rework: 'x' }).refusal).toBe('not_allowed');
  });
});
