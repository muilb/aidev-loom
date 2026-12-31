// Nút nào hiện trên thẻ (F17 R9, R19, R21, R26; T-17-23), hàm thuần.
import type { Card, ClaimView } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { cardActions } from '../src/screens/board/card-actions.ts';
import { FAKE_DEVICES, FAKE_JOINED, FAKE_MEMBERS, fakeCard, fakeClaim } from '../src/screens/board/fake-data.ts';

const { an, binh } = FAKE_MEMBERS;

describe('cardActions', () => {
  const facts = { hasOpenSprint: true, needsPrLink: false, accepted: false };
  const shown = (over: Partial<Card>, claim: ClaimView | null = null, f = facts) =>
    Object.entries(cardActions(fakeCard(1, { sprintId: 'x', assigneeId: an, ...over }, claim), FAKE_JOINED, f)).filter(([, on]) => on).map(([k]) => k);

  it('đúng nút theo trạng thái, người và máy giữ thẻ', () => {
    expect(shown({ state: 'backlog' })).toEqual([]);
    expect(shown({ state: 'ready' })).toEqual(['start']);
    expect(shown({ state: 'ready', assigneeId: binh })).toEqual([]);
    expect(shown({ state: 'ready', mode: 'agent' })).toEqual([]);
    expect(shown({ state: 'ready', mode: 'agent' }, null, { ...facts, accepted: true })).toEqual(['start']);
    expect(shown({ state: 'doing' }, fakeClaim())).toEqual(['link', 'release']);
    expect(shown({ state: 'doing' }, fakeClaim({ deviceId: FAKE_DEVICES.binhPc }))).toEqual(['release']);
    expect(shown({ state: 'doing', mode: 'agent' }, fakeClaim())).toEqual(['release']);
    expect(shown({ state: 'doing', mode: 'agent' }, fakeClaim(), { ...facts, needsPrLink: true })).toEqual(['link', 'release']);
    expect(shown({ state: 'done' })).toEqual([]);
  });

  it('AC-17-28: người khác chỉ trả lại được khi máy giữ thẻ mất liên lạc', () => {
    const theirs = { memberId: binh, deviceId: FAKE_DEVICES.binhPc };
    expect(shown({ state: 'doing', assigneeId: binh }, fakeClaim(theirs))).toEqual([]);
    expect(shown({ state: 'doing', assigneeId: binh }, fakeClaim({ ...theirs, lost: true }))).toEqual(['release']);
  });

  it('AC-17-12: người phụ trách không có nút xác nhận xong', () => {
    expect(shown({ state: 'review' })).toEqual(['waitsForOther']);
    expect(shown({ state: 'review', assigneeId: binh })).toEqual(['review']);
  });

  it('AC-17-62: "Nhờ AI review" chỉ có ở "Chờ review" khi có link PR; ai cũng bấm được, kể cả người phụ trách', () => {
    const prUrl = 'https://github.com/acme/web/pull/30';
    expect(shown({ state: 'review', prUrl })).toEqual(['askAi', 'waitsForOther']);
    expect(shown({ state: 'review', prUrl, assigneeId: binh })).toEqual(['review', 'askAi']);
    for (const state of ['backlog', 'ready', 'doing', 'done', 'cancelled'] as const) expect(shown({ state, prUrl }), state).not.toContain('askAi');
  });
});
