// T-17-103: báo link PR về trạm (F17 R52): chỉ khi sprint đó có ở trạm đang nối.
import { ApiFailure, apiError } from '@aidev/contracts';
import { expect, it } from 'vitest';
import type { BatchStore } from '../src/batches.ts';
import { lessonHolds } from '../src/lesson-holds.ts';
import type { NoteStation } from '../src/station.ts';

it('máy đã chuyển trạm: link của sprint ở trạm cũ không gửi đi, link khác vẫn gửi; đã gửi rồi thì thôi', async () => {
  const PR = 'https://git.example.test/nhom/web/pull/';
  const rows = ['cu', 'moi'].map((sprintId, i) => ({ id: `b${i}`, projectId: 'p', sprintId, prUrl: `${PR}${i}`, lessons: [{ noteId: `n${i}`, rev: 1 }] }));
  const sent: unknown[] = [];
  const lessons = {
    sprint: (_p: string, id: string) => (id === 'moi' ? Promise.resolve({ notes: [] }) : Promise.reject(new ApiFailure(apiError('not_found', 'không có sprint')))),
    end: (...args: unknown[]) => (sent.push(args), Promise.resolve({ ok: true, notes: [] })),
  };
  const holds = lessonHolds({ now: () => 0 }, { fromStation: () => rows } as unknown as BatchStore, () => ({ lessons }) as unknown as NoteStation);
  for (let i = 0; i < 2; i++) {
    holds.report();
    await new Promise((r) => setTimeout(r, 20));
  }
  expect(sent).toEqual([[['n1'], `${PR}1`, 'b1']]);
});
