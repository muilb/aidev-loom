import { expect, it } from 'vitest';
import { placeAfter } from '../../src/store/order.ts';

const column = [{ id: 'a', position: 10 }, { id: 'b', position: 11 }, { id: 'c', position: 500 }];

it('còn chỗ giữa hai thẻ → chỉ đổi vị trí thẻ được kéo', () => {
  expect(placeAfter(column, 'x', 'b')).toEqual([{ id: 'x', position: 255 }]);
  expect(placeAfter(column, 'x', null)).toEqual([{ id: 'x', position: 4 }]);
  expect(placeAfter(column, 'x', 'c')).toEqual([{ id: 'x', position: 1524 }]);
});

it('hết chỗ → đánh số lại cả cột, đúng thứ tự mới; cột trống thì vẫn đặt được', () => {
  expect(placeAfter(column, 'x', 'a').map((s) => s.id)).toEqual(['a', 'x', 'b', 'c']);
  expect(new Set(placeAfter(column, 'x', 'a').map((s) => s.position)).size).toBe(4);
  expect(placeAfter([], 'x', null)).toEqual([{ id: 'x', position: 1023 }]);
});
