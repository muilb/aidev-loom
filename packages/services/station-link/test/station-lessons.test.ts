// T-17-103: đọc ghi nhớ của sprint để chọn bài học (F15 R38): chỉ sprint thuộc đúng project đang mở.
import type { BoardSnapshot } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { createStationLessons } from '../src/index.ts';

it('sprint của project khác → not_found, không hỏi trạm ghi nhớ của nó', async () => {
  const asked: string[] = [];
  const board = { project: { key: 'WEB' }, sprints: [{ id: 's1', name: 'Sprint 1' }], members: [{ id: 'm1', name: 'An' }], cards: [] } as unknown as BoardSnapshot;
  const lessons = createStationLessons({
    send: () => Promise.resolve(null), newId: () => 'x', board: () => Promise.resolve(board), me: () => ({ id: 'm1', name: 'An' }),
    read: (id) => (asked.push(id), Promise.resolve({ notes: [], refused: 0, closedAt: null })),
  });
  await expect(lessons.sprint('p', 's2')).rejects.toMatchObject({ error: { code: 'not_found' } });
  expect(asked).toEqual([]);
  expect(await lessons.sprint('p', 's1')).toMatchObject({ name: 'Sprint 1', me: 'An' });
  expect(asked).toEqual(['s1']);
});
