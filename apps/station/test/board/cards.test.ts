import { CardSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { AN, BINH, draft, station } from './station.ts';

describe('tạo và sửa thẻ', () => {
  it('thẻ mới ở cuối Backlog, số việc tăng dần trong project', () => {
    const s = station();
    const first = s.newCard({ title: 'Một' });
    const second = s.newCard({ title: 'Hai' });
    expect(CardSchema.parse(s.card(second.id))).toEqual(second);
    expect([first.number, second.number, second.state, second.rev]).toEqual([1, 2, 'backlog', 1]);
    expect(s.column('backlog')).toEqual(['Một', 'Hai']);
  });

  it('AC-17-29, R28: hai người sửa từ cùng một bản → người sau bị từ chối kèm bản mới, bản đã lưu không đổi', () => {
    const s = station();
    const card = s.newCard();
    s.ok(AN, 'card.update', { cardId: card.id, expectedRev: 1, draft: draft({ request: 'Bản của An' }) });
    const late = { cardId: card.id, expectedRev: 1, draft: draft({ request: 'Bản của Bình' }) };
    expect(s.refused(BINH, 'card.update', late)).toEqual({ code: 'card_changed', card: s.card(card.id) });
    expect(s.card(card.id)).toMatchObject({ request: 'Bản của An', rev: 2 });
    expect(s.ok(BINH, 'card.update', { ...late, expectedRev: 2 }).card).toMatchObject({ request: 'Bản của Bình', rev: 3 });
  });

  it('lưu mà không đổi gì → không tăng số bản, không thêm dòng lịch sử', () => {
    const s = station();
    const card = s.newCard();
    expect(s.ok(AN, 'card.update', { cardId: card.id, expectedRev: 1, draft: draft() }).card).toEqual(card);
    expect(s.log(card.id).history).toHaveLength(1);
  });

  it('R21: chỉ đổi người phụ trách khi thẻ ở "Backlog" hoặc "Sẵn sàng"; phần khác vẫn sửa được', () => {
    const s = station();
    const { id } = s.newCard();
    for (const state of ['doing', 'review', 'done', 'cancelled'] as const) {
      s.force(id, state);
      const handOver = { cardId: id, expectedRev: s.card(id).rev, draft: draft({ assigneeId: BINH.memberId }) };
      expect(s.refused(AN, 'card.update', handOver), state).toEqual({ code: 'move_refused', refusal: 'not_allowed' });
    }
    s.force(id, 'doing');
    s.ok(AN, 'card.update', { cardId: id, expectedRev: 1, draft: draft({ title: 'Tên mới' }) });
    s.force(id, 'ready');
    expect(s.ok(AN, 'card.update', { cardId: id, expectedRev: 2, draft: draft({ assigneeId: BINH.memberId }) }).card?.assigneeId).toBe(BINH.memberId);
  });

  it('người phụ trách, project hay thẻ không có → từ chối, không để lại gì', () => {
    const s = station();
    const none = 'Z'.repeat(26);
    expect(s.refused(AN, 'card.create', { projectId: s.projectId, draft: draft({ assigneeId: none }) }).code).toBe('invalid_input');
    expect(s.refused(AN, 'card.create', { projectId: none, draft: draft() }).code).toBe('not_found');
    expect(s.refused(AN, 'card.update', { cardId: none, expectedRev: 1, draft: draft() }).code).toBe('not_found');
    expect(s.refused(AN, 'card.create', { projectId: s.projectId, draft: { ...draft(), state: 'done' } }).code).toBe('invalid_input');
    expect(s.refused(AN, 'project.create', { key: 'WS', name: 'khác', repoUrl: null }).code).toBe('project_exists');
    expect(s.column('backlog')).toEqual([]);
  });
});

describe('chuyển và huỷ thẻ (R5, R9)', () => {
  it('đủ mục và có sprint mở → "Sẵn sàng", thẻ vào sprint đó, đứng cuối cột', () => {
    const s = station();
    const [a, b] = [s.newCard({ title: 'A' }), s.newCard({ title: 'B' })];
    const sprintId = s.openSprint();
    s.ok(BINH, 'card.move', { cardId: b.id, expectedRev: 1, to: 'ready' });
    expect(s.ok(BINH, 'card.move', { cardId: a.id, expectedRev: 1, to: 'ready' }).card).toMatchObject({ state: 'ready', sprintId, rev: 2 });
    expect(s.column('ready')).toEqual(['B', 'A']);
  });

  it('AC-17-22 (phần trạm): thiếu mục, cỡ L hoặc chưa có sprint → từ chối và nêu đủ mục còn thiếu', () => {
    const s = station();
    const { id } = s.newCard({ size: 'L', assigneeId: null });
    expect(s.refused(AN, 'card.move', { cardId: id, expectedRev: 1, to: 'ready' })).toEqual({
      code: 'move_refused', refusal: 'not_ready', gaps: ['assignee', 'size_too_large', 'sprint'],
    });
    expect(s.card(id)).toMatchObject({ state: 'backlog', rev: 1 });
  });

  it('huỷ được từ mọi trạng thái trừ "Xong"; số bản cũ thì không', () => {
    const s = station();
    for (const state of ['backlog', 'ready', 'doing', 'review'] as const) {
      const { id } = s.newCard();
      s.force(id, state);
      expect(s.ok(BINH, 'card.move', { cardId: id, expectedRev: 1, to: 'cancelled' }).card?.state).toBe('cancelled');
      expect(s.refused(BINH, 'card.move', { cardId: id, expectedRev: 1, to: 'cancelled' }).code).toBe('card_changed');
    }
    const { id } = s.newCard();
    s.force(id, 'done');
    expect(s.refused(BINH, 'card.move', { cardId: id, expectedRev: 1, to: 'cancelled' })).toEqual({ code: 'move_refused', refusal: 'not_allowed' });
  });

  it('không dùng `card.move` để đưa thẻ đang làm hoặc chờ review về "Sẵn sàng"', () => {
    const s = station();
    s.openSprint();
    const { id } = s.newCard();
    for (const [state, who] of [['doing', AN], ['review', BINH]] as const) {
      s.force(id, state);
      expect(s.refused(who, 'card.move', { cardId: id, expectedRev: 1, to: 'ready' }).refusal, state).toBe('reason_required');
    }
  });
});

describe('sắp thứ tự', () => {
  it('đặt sau một thẻ hoặc lên đầu cột, số bản giữ nguyên', () => {
    const s = station();
    const [a, b, c] = [s.newCard({ title: 'A' }), s.newCard({ title: 'B' }), s.newCard({ title: 'C' })];
    s.ok(BINH, 'card.order', { cardId: c.id, afterId: null });
    expect(s.column('backlog')).toEqual(['C', 'A', 'B']);
    s.ok(BINH, 'card.order', { cardId: c.id, afterId: a.id });
    expect(s.column('backlog')).toEqual(['A', 'C', 'B']);
    s.ok(BINH, 'card.order', { cardId: a.id, afterId: b.id });
    expect(s.column('backlog')).toEqual(['C', 'B', 'A']);
    expect(s.card(c.id).rev).toBe(1);
  });

  it('kéo lên đầu tới khi hết chỗ → thứ tự vẫn đúng, thẻ nào đổi vị trí cũng có dòng lịch sử để app khác nhận được', () => {
    const s = station();
    const cards = ['A', 'B', 'C'].map((title) => s.newCard({ title }));
    for (let i = 0; i < 40; i++) {
      const before = cards.map((c) => ({ id: c.id, position: s.card(c.id).position, lines: s.log(c.id).history.length }));
      s.ok(AN, 'card.order', { cardId: cards[i % 3]?.id, afterId: null });
      expect(s.column('backlog')[0]).toBe(cards[i % 3]?.title);
      for (const c of before.filter((x) => s.card(x.id).position !== x.position)) expect(s.log(c.id).history).toHaveLength(c.lines + 1);
    }
    expect(s.column('backlog')).toEqual(['A', 'C', 'B']);
  });

  it('thẻ mốc ở cột khác, không có, hoặc là chính nó → từ chối', () => {
    const s = station();
    const [a, b] = [s.newCard(), s.newCard()];
    s.force(b.id, 'ready');
    for (const afterId of [b.id, a.id, 'Z'.repeat(26)]) expect(s.refused(AN, 'card.order', { cardId: a.id, afterId }).code).toBe('invalid_input');
  });
});
