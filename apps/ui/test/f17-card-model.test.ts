// Hàm thuần của form thẻ (F17 R28; T-17-20): ô đã sửa, xung đột, giá trị gửi đi.
import { describe, expect, it } from 'vitest';
import { changedFields, checkCard, clashes, editCard, formOf, keepMine, mergeForm } from '../src/screens/board/card-form.ts';
import { fakeCard } from '../src/screens/board/fake-data.ts';

describe('card-form', () => {
  const old = formOf(fakeCard(1, { title: 'A', request: 'r' }).card);
  const now = { ...old, title: 'B', size: 'M' as const };

  it('ô chưa sửa lấy bản mới; ô cả hai cùng sửa là xung đột cho tới khi chọn', () => {
    const edits = editCard(editCard({}, 'title', 'C', old), 'request', 'r2', old);
    expect(mergeForm(edits, now)).toMatchObject({ title: 'C', request: 'r2', size: 'M' });
    expect(clashes(edits, now)).toEqual(['title']);
    expect(clashes(keepMine(edits, 'title', now), now)).toEqual([]);
    expect(clashes(editCard(edits, 'title', 'B', now), now)).toEqual([]);
    expect(clashes(edits, { ...now, title: 'C' })).toEqual([]);
  });

  it('gõ lại đúng giá trị cũ thì hết thay đổi; dòng trống trong điều kiện xong bị bỏ', () => {
    expect(changedFields(editCard(editCard({}, 'title', 'C', old), 'title', 'A', old), old)).toEqual([]);
    expect(checkCard({ ...old, criteria: ' a \n\n b\n' }).draft.criteria).toEqual(['a', 'b']);
    expect([...checkCard({ ...old, title: ' ' }).invalid]).toEqual(['title']);
  });
});
