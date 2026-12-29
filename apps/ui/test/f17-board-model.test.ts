// Hàm thuần của màn Bảng việc (T-17-19): chia cột, đích chuyển, chỗ đứng mới trong cột.
import { describe, expect, it } from 'vitest';
import { fakeCard, fakeId } from '../src/screens/board/fake-data.ts';
import { afterIdBefore, columnSteps, moveTargets, soleReviewer, toColumns } from '../src/screens/board/model.ts';

const id = (n: number) => fakeId('C', n);
const column = [1, 2, 3, 4].map((n) => fakeCard(n));

describe('model của bảng việc', () => {
  it('chia cột theo thứ tự trong cột; thẻ đã huỷ không hiện', () => {
    const cols = toColumns([fakeCard(1, { position: 5 }), fakeCard(2, { position: 1 }), fakeCard(3, { state: 'done' }), fakeCard(4, { state: 'cancelled' })]);
    expect(cols.backlog.map((c) => c.card.number)).toEqual([2, 1]);
    expect(Object.values(cols).flat()).toHaveLength(3);
  });

  it('đích chuyển lấy từ `checkMove`: thẻ thiếu mục thì nêu đủ mục; thẻ xong không đi đâu nữa', () => {
    const full = { assigneeId: fakeId('M', 1) };
    expect(moveTargets(fakeCard(1, full).card, true).map((m) => [m.to, m.result.ok])).toEqual([['ready', true], ['cancelled', true]]);
    expect(moveTargets(fakeCard(1, { size: 'L', request: ' ' }).card, false)[0]?.result).toEqual({ ok: false, refusal: 'not_ready', gaps: ['request', 'assignee', 'size_too_large', 'sprint'] });
    expect(moveTargets(fakeCard(1, { state: 'doing' }).card, true).map((m) => m.to)).toEqual(['cancelled']);
    expect(moveTargets(fakeCard(1, { state: 'done' }).card, true)).toEqual([]);
  });

  it('đứng trước một thẻ, về đầu, về cuối; không tính chính thẻ đang chuyển', () => {
    expect(afterIdBefore(column, id(4), id(2))).toBe(id(1));
    expect(afterIdBefore(column, id(4), id(1))).toBeNull();
    expect(afterIdBefore(column, id(1), null)).toBe(id(4));
    expect(afterIdBefore(column, id(1), id(2))).toBeNull();
  });

  it('thẻ đích vừa rời cột → thẻ đang kéo ở yên, không nhảy lên đầu', () => {
    expect(afterIdBefore(column, id(1), id(9))).toBeUndefined();
  });

  it('chờ ai review: chỉ nêu tên khi còn đúng một người khác người phụ trách', () => {
    const [an, binh, chi] = ['An', 'Bình', 'Chi'].map((name) => ({ id: name, name })) as [{ id: string; name: string }, { id: string; name: string }, { id: string; name: string }];
    const { card } = fakeCard(1, { state: 'review', assigneeId: an.id });
    expect(soleReviewer(card, [an, binh])).toBe('Bình');
    expect(soleReviewer(card, [an, binh, chi])).toBeNull();
    expect(soleReviewer({ ...card, state: 'doing' }, [an, binh])).toBeNull();
  });

  it('lên / xuống tính theo thẻ đang thấy, thẻ bị lọc ẩn giữ chỗ', () => {
    const shown = column.filter((c) => c.card.number !== 2);
    expect([...columnSteps(column, shown)]).toEqual([
      [id(1), { up: undefined, down: id(3) }],
      [id(3), { up: null, down: id(4) }],
      [id(4), { up: id(2), down: undefined }],
    ]);
  });

  it('5 000 thẻ: mỗi thẻ chỉ được đọc vài lần, không dò lại cả cột cho từng thẻ', () => {
    let reads = 0;
    const big = Array.from({ length: 5000 }, (_, i) => {
      const row = fakeCard(i + 1);
      return { claim: null, get card() {
        reads++;
        return row.card;
      } };
    });
    expect(columnSteps(big, big).get(id(3000))).toEqual({ up: id(2998), down: id(3001) });
    expect(reads).toBeLessThanOrEqual(3 * big.length);
  });
});
