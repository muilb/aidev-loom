// Hàm thuần của hộp mở và đóng sprint (F17 R8; T-17-21).
import { describe, expect, it } from 'vitest';
import { fakeCard, fakeId, fakeSprint } from '../src/screens/board/fake-data.ts';
import { invalidSprint, placeCards, suggestSprint, unfinishedCards } from '../src/screens/board/sprint-model.ts';

describe('sprint-model', () => {
  it('gợi ý sprint sau: tăng số cuối tên, dài bằng sprint trước, qua được cuối năm', () => {
    const prev = fakeSprint(9, { startsOn: '2026-12-01', endsOn: '2026-12-14' });
    expect(suggestSprint(prev, '2026-12-29')).toEqual({ name: 'Sprint 10', goal: '', startsOn: '2026-12-29', endsOn: '2027-01-11' });
    expect(suggestSprint({ ...prev, name: 'Đợt đầu' }, '2026-12-29').name).toBe('');
    expect(suggestSprint(undefined, '2026-12-29')).toMatchObject({ name: '', endsOn: '2027-01-11' });
  });

  it('thiếu tên, thiếu ngày hoặc ngày ngược thì chỉ đúng ô sai', () => {
    const ok = suggestSprint(fakeSprint(1), '2026-12-29');
    expect(invalidSprint(ok).size).toBe(0);
    expect([...invalidSprint({ ...ok, name: ' ' })]).toEqual(['name']);
    expect([...invalidSprint({ ...ok, startsOn: '' })]).toEqual(['startsOn']);
    expect([...invalidSprint({ ...ok, endsOn: '2026-12-28' })]).toEqual(['endsOn']);
  });

  it('chỉ thẻ "Sẵn sàng" về backlog được, dù trước đó đã chọn', () => {
    const sprintId = fakeId('S', 3);
    const row = (n: number, state: 'ready' | 'doing' | 'review' | 'done' | 'cancelled') => fakeCard(n, { state, sprintId });
    const cards = unfinishedCards([row(5, 'review'), row(1, 'ready'), row(2, 'doing'), row(3, 'done'), row(4, 'cancelled'), fakeCard(6)], sprintId);
    expect(cards.map((c) => c.number)).toEqual([1, 2, 5]);
    expect(placeCards(cards, new Set(cards.map((c) => c.id)))).toEqual({ toBacklog: [fakeId('C', 1)], toNext: [fakeId('C', 2), fakeId('C', 5)] });
  });
});
