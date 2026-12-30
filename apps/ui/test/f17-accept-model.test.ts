// Hàm thuần của màn nhận việc (F17 R10b, INV-22; T-17-28).
import { describe, expect, it } from 'vitest';
import { acceptRows, shownWork, versionKey, waitingForMe, type AcceptPreview } from '../src/screens/board/accept-model.ts';
import { FAKE_MEMBERS, fakeCard, fakeClaim, fakeId } from '../src/screens/board/fake-data.ts';

const item = (over: Partial<AcceptPreview> = {}): AcceptPreview => ({
  cardId: fakeId('C', 1), contentHash: 'a'.repeat(64), agentRequest: 'x', workflow: { source: 'built-in', hash: 'b'.repeat(64) }, fromBase: false, blocked: null, size: 'S', workflowId: 'implement', ...over,
});

describe('accept-model', () => {
  it('INV-22: cỡ và workflow theo bản đang nhận; engine chưa trả thì theo bảng', () => {
    const { card } = fakeCard(1, { size: 'M', workflow: 'cu' });
    expect(shownWork(item({ size: 'S', workflowId: 'moi' }), card)).toEqual({ size: 'S', workflow: 'moi' });
    expect(shownWork(item({ size: null, workflowId: 'moi' }), card).size).toBeNull();
    expect(shownWork(item({ size: null, workflowId: null }), card)).toEqual({ size: 'M', workflow: 'cu' });
  });

  it('chọn sẵn thẻ sạch; ký tự ẩn, bị chặn, thiếu workflow hoặc vừa đổi thì không', () => {
    const checked = (i: AcceptPreview, opened = new Set([versionKey(i)])) => acceptRows([i], opened, new Map())[0]?.checked;
    expect(checked(item())).toBe(true);
    expect(checked(item({ agentRequest: 'x\u200B' }))).toBe(false);
    expect(checked(item({ blocked: 'project_untrusted' }))).toBe(false);
    expect(checked(item({ workflow: null }))).toBe(false);
    expect(checked(item(), new Set())).toBe(false);
  });

  it('lựa chọn gắn với đúng bản đã hiện: đổi nội dung, workflow hay cách làm thì phải chọn lại', () => {
    const opened = new Set([versionKey(item())]);
    const choices = new Map([[versionKey(item()), true]]);
    for (const next of [item({ contentHash: 'c'.repeat(64) }), item({ workflow: { source: 'project', hash: 'b'.repeat(64) } }), item({ fromBase: true })])
      expect(acceptRows([next], opened, choices)[0]).toMatchObject({ checked: false, changed: true });
  });

  it('đếm việc giao cho agent của mình chưa nhận và chưa máy nào giữ', () => {
    const mine = { state: 'ready', mode: 'agent', assigneeId: FAKE_MEMBERS.an } as const;
    const cards = [fakeCard(1, mine), fakeCard(2, mine), fakeCard(3, { ...mine, mode: 'self' }), fakeCard(4, { ...mine, assigneeId: FAKE_MEMBERS.binh }), fakeCard(5, mine, fakeClaim())];
    const local = [{ cardId: fakeId('C', 2), accept: 'accepted' as const, sessionId: null, needsPrLink: false }];
    expect(waitingForMe(cards, local, FAKE_MEMBERS.an)).toBe(1);
    expect(waitingForMe(cards, local, null)).toBe(0);
  });
});
